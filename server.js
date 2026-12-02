const express = require('express');
const { MongoClient } = require('mongodb');
const { randomBytes, scryptSync, createHmac, timingSafeEqual } = require('node:crypto');
const { join } = require('node:path');

function problem(status, message) {
  throw Object.assign(new Error(message), { status });
}
function required(value, label, min, max) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max)
    problem(400, label + ' debe tener entre ' + min + ' y ' + max + ' caracteres.');
  return value.trim();
}
function number(value, label, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (!/^[0-9]+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) ||
      Number(value) < min || Number(value) > max) problem(400, label + ' inválido.');
  return Number(value);
}
function choice(value, values, label) {
  if (!values.includes(value)) problem(400, label + ' inválido.');
  return value;
}
function emailFor(value) {
  const email = required(value, 'Correo', 5, 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problem(400, 'Correo inválido.');
  return email;
}
function hash(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
const jwtKey = process.env.JWT_SECRET || randomBytes(32).toString('hex');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const header = encode({ alg: 'HS256', typ: 'JWT' });
const sign = input => createHmac('sha256', jwtKey).update(input).digest('base64url');
function same(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function tokenFor(user) {
  const data = header + '.' + encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 7200 });
  return data + '.' + sign(data);
}
function admin(req, res, next) {
  if (req.user.role !== 'admin') problem(403, 'Necesitas permiso de organizador.');
  next();
}
function owner(req, team) {
  if (req.user.role !== 'admin' && team.captain_id !== req.user.id)
    problem(403, 'Este equipo está a cargo de otro capitán.');
}

const statuses = ['abierto','en_curso','finalizado','cancelado','cerrado'];
const occupied = ['aceptado','campeon'];
const activeRegistrations = ['pendiente_confirmacion','aceptado'];
const activeEvents = ['abierto','en_curso','cerrado'];
const gameNames = ['VALORANT','League of Legends','Rocket League'];
const collections = ['users','categories','events','teams','members','registrations','settings'];
let client;
let db;

function collection(name) {
  return db.collection(name);
}

function access(session) {
  const options = { session };
  return {
    session,
    one: (name, query, extra = {}) => collection(name).findOne(query, { ...options, ...extra }),
    list: (name, query = {}, extra = {}) => collection(name).find(query, { ...options, ...extra }).toArray(),
    count: (name, query) => collection(name).countDocuments(query, options),
    insert: async (name, values) => {
      const counter = await collection('settings').findOneAndUpdate(
        { _id: 'sequence:' + name }, { $inc: { value: 1 } },
        { ...options, upsert: true, returnDocument: 'after' });
      await collection(name).insertOne({ _id: counter.value, ...values }, options);
      return counter.value;
    },
    update: (name, id, values) => collection(name).updateOne({ _id: id }, { $set: values }, options),
    remove: (name, id) => collection(name).deleteOne({ _id: id }, options),
    removeMany: (name, filter) => collection(name).deleteMany(filter, options)
  };
}

async function write(action) {
  return client.withSession(session => session.withTransaction(async () => {
    // Serialize writes so capacity and membership checks see the last committed result.
    await collection('settings').updateOne({ _id: 'write-lock' }, { $inc: { version: 1 } }, { session });
    return action(access(session));
  }));
}

async function exists(data, name, value) {
  const row = await data.one(name, { _id: number(value,'ID') });
  if (!row) problem(404, 'El elemento solicitado no existe.');
  return row;
}

function view({ _id, ...fields }) {
  return { id: _id, ...fields };
}

function userView({ _id, name, email, role }) {
  return { id: _id, name, email, role };
}

async function auth(req, res, next) {
  const parts = /^Bearer ([\w.-]+)$/.exec(req.get('authorization') || '')?.[1].split('.');
  if (!parts || parts.length !== 3 || parts[0] !== header ||
      !same(parts[2], sign(parts[0] + '.' + parts[1]))) problem(401, 'Inicia sesión.');
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  const user = await access().one('users', { _id: payload.sub });
  if (!user || payload.exp <= Date.now() / 1000) problem(401, 'La sesión venció.');
  req.user = userView(user);
  next();
}

async function seed() {
  const indexes = {
    users: [{ key: { email:1 }, unique:true }],
    categories: [{ key: { name:1 }, unique:true }],
    teams: [{ key: { tag:1 }, unique:true }, { key: { captain_id:1 } }],
    members: [{ key: { user_id:1,category_id:1 }, unique:true }, { key: { team_id:1 } }],
    events: [{ key: { kind:1,date:1 } }],
    registrations: [{ key: { event_id:1,team_id:1 }, unique:true }, { key: { team_id:1 } }]
  };
  const existing = new Set((await db.listCollections({}, { nameOnly:true }).toArray()).map(row => row.name));
  for (const name of collections) {
    if (!existing.has(name)) {
      try { await db.createCollection(name); }
      catch (error) { if (error.code !== 48) throw error; }
    }
    if (indexes[name]) await collection(name).createIndexes(indexes[name]);
  }
  await collection('settings').updateOne({ _id:'write-lock' }, { $setOnInsert:{ version:0 } }, { upsert:true });
  await write(async data => {
    if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
      const email = emailFor(process.env.ADMIN_EMAIL);
      const password = required(process.env.ADMIN_PASSWORD,'Contraseña de administrador',8,128);
      const existingAdmin = await data.one('users', { email });
      if (existingAdmin && existingAdmin.role !== 'admin') throw new Error('ADMIN_EMAIL ya pertenece a un capitán.');
      if (!existingAdmin) await data.insert('users',{ name:'Organizador', email, password:hash(password), role:'admin' });
    }
    if (await data.one('settings',{ _id:'seed' })) return;
    const categoryIds = [];
    for (const name of gameNames) categoryIds.push(await data.insert('categories',{ name }));
    const featured = ['Nexus Open','Rift Masters','Rocket Clash'];
    for (let index = 0; index < 18; index++) {
      const game = index % 3;
      await data.insert('events',{
        name: index < 3 ? featured[game] : index === 17 ? 'Scrim nocturno' : featured[game] + ' · Fecha ' + (index + 1),
        category_id: categoryIds[game], kind:index === 17 ? 'scrim' : 'torneo', format:['5v5','5v5','3v3'][game],
        capacity:[32,16,16][game], date:new Date(Date.now() + (index + 3) * 86400000).toISOString(),
        status:'abierto', image:'/img/game-' + (game + 1) + '.png'
      });
    }
    await collection('settings').insertOne({ _id:'seed' }, { session: data.session });
  });
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit:'32kb' }));

function read(path, guards, action) {
  app.get('/api/' + path, ...guards, async (req,res) => res.json(await action(access(),req)));
}

function change(method, path, guards, action) {
  app[method]('/api/' + path, ...guards, async (req,res) => {
    const result = await write(data => action(data,req));
    if (method === 'delete') return res.sendStatus(204);
    res.status(method === 'post' ? 201 : 200).json(result);
  });
}

const privateRoute = [auth];
const adminRoute = [auth,admin];
const pathId = req => req.params.id;

read('health', [], async () => ({ ok:(await db.command({ ping:1 })).ok === 1 }));
change('post','auth/register',[],async (data,req) => {
  const { name,email,password } = req.body || {};
  return { id:await data.insert('users',{
    name:required(name,'Nombre',2,60), email:emailFor(email),
    password:hash(required(password,'Contraseña',8,128)), role:'capitan'
  }) };
});
app.post('/api/auth/login', async (req,res) => {
  const { email,password } = req.body || {};
  const user = await access().one('users',{ email:emailFor(email) });
  const input = required(password,'Contraseña',1,128);
  const result = hash(input,user?.password.split(':')[0] || '00000000000000000000000000000000');
  if (!user || !same(result,user.password)) problem(401,'Correo o contraseña incorrectos.');
  res.json({ token:tokenFor(userView(user)) });
});
read('auth/me',privateRoute,(data,req) => req.user);
read('users',adminRoute,async data => (await data.list('users',{}, { sort:{ name:1 } })).map(userView));
read('users/:id',adminRoute,async (data,req) => userView(await exists(data,'users',pathId(req))));
change('patch','users/:id',adminRoute,async (data,req) => {
  const { _id:id } = await exists(data,'users',pathId(req));
  if (id === req.user.id) problem(409,'No puedes cambiar tu propio rol.');
  const role = choice(req.body?.role,['admin','capitan'],'Rol');
  await data.update('users',id,{ role });
  return { id,role };
});

read('categories',[],async data => (await data.list('categories',{}, { sort:{ _id:1 } })).map(view));
read('categories/:id',[],async (data,req) => view(await exists(data,'categories',pathId(req))));
change('post','categories',adminRoute,async (data,req) => ({
  id:await data.insert('categories',{ name:required(req.body?.name,'Videojuego',2,50) })
}));
change('put','categories/:id',adminRoute,async (data,req) => {
  const { _id:id } = await exists(data,'categories',pathId(req));
  await data.update('categories',id,{ name:required(req.body?.name,'Videojuego',2,50) });
  return { id };
});
change('delete','categories/:id',adminRoute,async (data,req) => {
  const { _id:id } = await exists(data,'categories',pathId(req));
  for (const name of ['events','teams','members']) {
    if (await data.one(name,{ category_id:id })) problem(409,'La categoría tiene registros relacionados.');
  }
  await data.remove('categories',id);
});

function seatsTaken(data,id) {
  return data.count('registrations',{ event_id:id,status:{ $in:occupied } });
}

async function eventView(data,event) {
  const [game,taken] = await Promise.all([data.one('categories',{ _id:event.category_id }),seatsTaken(data,event._id)]);
  return { ...view(event),category:game?.name,seats:event.capacity-taken };
}

read('events',[],async (data,req) => {
  const query = req.query;
  const page = number(query.page ?? '1','Página',1,100000);
  const size = number(query.size ?? '15','Tamaño de página',1,15);
  const filter = {};
  if (query.q) filter.name = { $regex:required(query.q,'Búsqueda',1,100).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i' };
  if (query.kind) filter.kind = choice(query.kind,['torneo','scrim'],'Tipo');
  if (query.category) filter.category_id = number(query.category,'Categoría');
  if (query.status) filter.status = choice(query.status,statuses,'Estado');
  const total = await data.count('events',filter);
  const rows = await data.list('events',filter,{ sort:{ date:1,_id:1 },skip:(page-1)*size,limit:size });
  return { page,pages:Math.max(1,Math.ceil(total/size)),total,items:await Promise.all(rows.map(row => eventView(data,row))) };
});
read('events/:id',[],async (data,req) => eventView(data,await exists(data,'events',pathId(req))));

async function eventFields(data,body = {}) {
  const category = await exists(data,'categories',body?.category_id);
  const date = new Date(required(body.date,'Fecha',10,35));
  if (Number.isNaN(date.getTime())) problem(400,'Fecha inválida.');
  const image = body.image ? required(body.image,'Imagen',1,500) :
    '/img/game-' + (category._id <= 3 ? category._id : 1) + '.png';
  if (!/^\/img\/game-[1-3]\.png$/.test(image) && !/^https:\/\/[^\s]+$/i.test(image))
    problem(400,'Usa una URL HTTPS para el banner.');
  return {
    name:required(body.name,'Nombre',2,80), category_id:category._id,
    kind:choice(body.kind,['torneo','scrim'],'Tipo'), format:choice(body.format,['1v1','3v3','5v5'],'Formato'),
    capacity:number(body.capacity,'Cupo',2,500), date:date.toISOString(),
    status:choice(body.status,statuses,'Estado'), image
  };
}

change('post','events',adminRoute,async (data,req) => ({
  id:await data.insert('events',await eventFields(data,req.body))
}));
change('put','events/:id',adminRoute,async (data,req) => {
  const old = await exists(data,'events',pathId(req));
  const fields = await eventFields(data,req.body);
  if (fields.capacity < await seatsTaken(data,old._id)) problem(409,'El cupo es menor a los lugares ocupados.');
  if (await data.one('registrations',{ event_id:old._id }) &&
      ['category_id','kind','format','date'].some(key => fields[key] !== old[key]))
    problem(409,'El juego, tipo, formato y horario se conservan cuando hay inscripciones.');
  await data.update('events',old._id,fields);
  return { id:old._id };
});
change('delete','events/:id',adminRoute,async (data,req) => {
  const { _id:id } = await exists(data,'events',pathId(req));
  if (await data.one('registrations',{ event_id:id })) problem(409,'El evento tiene inscripciones.');
  await data.remove('events',id);
});

async function ownedTeam(data,req,value) {
  const row = await exists(data,'teams',value);
  owner(req,row);
  return row;
}

async function roster(data,teamId) {
  const rows = await data.list('members',{ team_id:teamId });
  return Promise.all(rows.map(async row => {
    const user = await data.one('users',{ _id:row.user_id });
    return { id:row._id,role:row.role,name:user.name,email:user.email };
  }));
}

read('teams',privateRoute,async (data,req) => {
  const rows = await data.list('teams',{ captain_id:req.user.id },{ sort:{ name:1 } });
  return Promise.all(rows.map(async row => ({
    ...view(row),category:(await data.one('categories',{ _id:row.category_id })).name
  })));
});
read('teams/:id',privateRoute,async (data,req) => {
  const team = await ownedTeam(data,req,pathId(req));
  return { ...view(team),members:await roster(data,team._id) };
});
function teamFields(body = {}) {
  return { name:required(body?.name,'Nombre',2,60),tag:required(body?.tag,'Tag',2,8).toUpperCase() };
}
change('post','teams',privateRoute,async (data,req) => {
  const { _id:category_id } = await exists(data,'categories',req.body?.category_id);
  const id = await data.insert('teams',{ ...teamFields(req.body),category_id,captain_id:req.user.id });
  await data.insert('members',{ team_id:id,user_id:req.user.id,category_id,role:'titular' });
  return { id };
});
change('put','teams/:id',privateRoute,async (data,req) => {
  const { _id:id } = await ownedTeam(data,req,pathId(req));
  await data.update('teams',id,teamFields(req.body));
  return { id };
});
change('delete','teams/:id',privateRoute,async (data,req) => {
  const { _id:id } = await ownedTeam(data,req,pathId(req));
  if (await data.one('registrations',{ team_id:id })) problem(409,'El equipo tiene inscripciones.');
  await data.removeMany('members',{ team_id:id });
  await data.remove('teams',id);
});

async function activeTeamEvents(data,teamId,excluding) {
  const rows = await data.list('registrations',{
    team_id:teamId,_id:{ $ne:excluding },status:{ $in:activeRegistrations }
  });
  return data.list('events',{ _id:{ $in:rows.map(row => row.event_id) },status:{ $in:activeEvents } });
}
async function editableRoster(data,team) {
  if ((await activeTeamEvents(data,team._id,0)).length)
    problem(409,'La alineación está reservada por una inscripción activa.');
}
read('members',privateRoute,async (data,req) => roster(data,(await ownedTeam(data,req,req.query.team))._id));
read('members/:id',privateRoute,async (data,req) => {
  const row = await exists(data,'members',pathId(req));
  await ownedTeam(data,req,row.team_id);
  return view(row);
});
change('post','members',privateRoute,async (data,req) => {
  const team = await ownedTeam(data,req,req.body?.team_id);
  await editableRoster(data,team);
  const user = await data.one('users',{ email:emailFor(req.body?.email) });
  if (!user) problem(404,'El jugador debe registrarse primero.');
  const role = choice(req.body?.role,['titular','suplente'],'Tipo de jugador');
  return { id:await data.insert('members',{ team_id:team._id,user_id:user._id,category_id:team.category_id,role }) };
});
change('put','members/:id',privateRoute,async (data,req) => {
  const member = await exists(data,'members',pathId(req));
  await editableRoster(data,await ownedTeam(data,req,member.team_id));
  await data.update('members',member._id,{ role:choice(req.body?.role,['titular','suplente'],'Tipo de jugador') });
  return { id:member._id };
});
change('delete','members/:id',privateRoute,async (data,req) => {
  const member = await exists(data,'members',pathId(req));
  const team = await ownedTeam(data,req,member.team_id);
  await editableRoster(data,team);
  if (member.user_id === team.captain_id) problem(409,'El capitán pertenece al equipo.');
  await data.remove('members',member._id);
});

async function registrationView(data,row) {
  const event = await data.one('events',{ _id:row.event_id });
  const team = await data.one('teams',{ _id:row.team_id });
  return { ...view(row),event:event.name,date:event.date,team:team.name,captain_id:team.captain_id };
}

read('registrations',privateRoute,async (data,req) => {
  const filter = {};
  for (const [param,field] of [['event','event_id'],['team','team_id']]) {
    if (req.query[param]) filter[field] = number(req.query[param],'ID');
  }
  if (req.query.captain || req.user.role !== 'admin') {
    const captain = req.query.captain ? number(req.query.captain,'ID') : req.user.id;
    if (req.user.role !== 'admin' && captain !== req.user.id) return [];
    const teams = await data.list('teams',{ captain_id:captain });
    const ids = teams.map(team => team._id);
    if (filter.team_id && !ids.includes(filter.team_id)) return [];
    if (!filter.team_id) filter.team_id = { $in:ids };
  }
  const rows = await data.list('registrations',filter,{ sort:{ _id:-1 } });
  return Promise.all(rows.map(row => registrationView(data,row)));
});
read('registrations/:id',privateRoute,async (data,req) => {
  const row = await exists(data,'registrations',pathId(req));
  await ownedTeam(data,req,row.team_id);
  return registrationView(data,row);
});

async function eligible(data,event,team,excluding = 0) {
  if (event.status !== 'abierto' || Date.parse(event.date) <= Date.now()) problem(409,'El registro está cerrado.');
  if (event.category_id !== team.category_id) problem(409,'El equipo debe ser del mismo juego.');
  const members = await data.list('members',{ team_id:team._id });
  const starters = members.filter(member => member.role === 'titular').length;
  if (starters !== Number(event.format[0]) || members.length - starters > 2)
    problem(409,'Necesitas ' + event.format[0] + ' titulares y máximo 2 suplentes.');
  const events = await activeTeamEvents(data,team._id,excluding);
  if (events.some(other => Math.abs(Date.parse(other.date)-Date.parse(event.date)) < 3600000))
    problem(409,'El equipo tiene otro evento dentro del mismo bloque de una hora.');
  if (await seatsTaken(data,event._id) >= event.capacity) problem(409,'Ya no hay cupos para este evento.');
}
change('post','registrations',privateRoute,async (data,req) => {
  const team = await ownedTeam(data,req,req.body?.team_id);
  const event = await exists(data,'events',req.body?.event_id);
  await eligible(data,event,team);
  return { id:await data.insert('registrations',{
    event_id:event._id,team_id:team._id,status:'pendiente_confirmacion',created_at:new Date().toISOString()
  }) };
});
change('put','registrations/:id',privateRoute,async (data,req) => {
  const row = await exists(data,'registrations',pathId(req));
  const team = await ownedTeam(data,req,row.team_id);
  const event = await exists(data,'events',row.event_id);
  if (req.user.role === 'admin') {
    const status = choice(req.body?.status,['aceptado','rechazado','eliminado','campeon'],'Estado');
    const allowed = { pendiente_confirmacion:['aceptado','rechazado'],aceptado:['eliminado','campeon'] };
    if (!(allowed[row.status] || []).includes(status)) problem(409,'Cambio de estado inválido.');
    if (status === 'aceptado') await eligible(data,event,team,row._id);
    await data.update('registrations',row._id,{ status });
  } else {
    if (row.status !== 'pendiente_confirmacion') problem(409,'Solo se pueden editar solicitudes pendientes.');
    const newTeam = await ownedTeam(data,req,req.body?.team_id);
    await eligible(data,event,newTeam,row._id);
    await data.update('registrations',row._id,{ team_id:newTeam._id });
  }
  return { id:row._id };
});
change('delete','registrations/:id',privateRoute,async (data,req) => {
  const row = await exists(data,'registrations',pathId(req));
  await ownedTeam(data,req,row.team_id);
  if (row.status !== 'pendiente_confirmacion') problem(409,'Solo se pueden retirar solicitudes pendientes.');
  await data.remove('registrations',row._id);
});

app.use('/api',(req,res) => res.status(404).json({ error:'Ruta de API no encontrada.' }));
app.use(express.static(join(__dirname,'public')));
app.use((req,res) => res.status(404).sendFile(join(__dirname,'public','404.html')));
app.use((error,req,res,next) => {
  if (error.status && error.status < 500) return res.status(error.status).json({
    error:error.type === 'entity.parse.failed' ? 'El JSON no es válido.' : error.message
  });
  if (error.code === 11000) return res.status(409).json({ error:'Ya existe un registro con estos datos.' });
  console.error(error.name,error.code || '');
  res.status(500).json({ error:'No se pudo completar la operación.' });
});

async function start() {
  if (!process.env.MONGODB_URI) throw new Error('Configura MONGODB_URI antes de iniciar.');
  client = new MongoClient(process.env.MONGODB_URI,{ serverSelectionTimeoutMS:10000 });
  await client.connect();
  db = client.db(process.env.MONGODB_DB || 'nexus_arena');
  await seed();
  app.listen(process.env.PORT || 3000,() => console.log('Nexus Arena · servidor listo'));
}
start().catch(async error => {
  console.error(error.name === 'MongoServerError' || error.name === 'MongoServerSelectionError' ||
    error.name === 'MongoParseError' ? 'Revisa la URI, permisos y acceso de red en MongoDB Atlas.' : error.message);
  await client?.close();
  process.exitCode = 1;
});
