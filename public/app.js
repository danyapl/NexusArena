const app = document.querySelector('#app');
const account = document.querySelector('#account');
let token = sessionStorage.getItem('nexus-token');
let user;
let categories = [];
let navigation = 0;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const dateFor = value => new Date(value).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
const labelFor = value => value.replaceAll('_',' ');
const button = (href, label, primary = false) => `<a class="button ${primary ? 'primary' : ''}" href="#${href}">${label}</a>`;
const options = (values, current = '') => values.map(([id,label]) =>
  `<option value="${escape(id)}" ${String(id) === String(current) ? 'selected' : ''}>${escape(label)}</option>`).join('');
const games = current => options(categories.map(game => [game.id, game.name]), current);
const selector = (label, name, list) => `<label>${label}<select required name="${name}">${list}</select></label>`;
const field = (label, name, type, value = '', attrs = '') => `<label>${label}<input name="${name}" type="${type}" value="${escape(value)}" ${attrs}></label>`;
const submit = label => `<div class="actions"><button class="button primary">${label}</button></div><div class="message" role="status"></div>`;
const states = ['abierto','en_curso','finalizado','cancelado','cerrado'];
const roles = [['titular','Titular'],['suplente','Suplente']];
const banner = item => `<div class="banner"><img src="${escape(item.image)}" alt=""><strong>${escape(item.category)}</strong></div>`;
function seatLabel(item) {
  if (item.status !== 'abierto' || Date.parse(item.date) <= Date.now())
    return item.status === 'abierto' ? 'Registro cerrado' : labelFor(item.status);
  return item.seats ? item.seats + ' cupos libres' : 'Sin cupo';
}
function cards(items) {
  if (!items.length) return '<p class="muted">No se encontraron eventos.</p>';
  return '<div class="grid">' + items.map(item => `<article class="card">${banner(item)}<section>
    <span class="badge">${seatLabel(item)}</span><h3>${escape(item.name)}</h3>
    <p class="muted">${escape(item.category)} · ${escape(item.format)}</p><p>${escape(dateFor(item.date))}</p>
    <div class="actions spread"><small class="muted">${item.capacity - item.seats} / ${item.capacity} equipos</small>
    ${button('evento/' + item.id, 'Ver detalle ↗')}</div></section></article>`).join('') + '</div>';
}
async function api(path, method = 'GET', body) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  const result = await fetch('/api/' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (result.status === 204) return;
  const payload = await result.json();
  if (!result.ok) throw Object.assign(new Error(payload.error), { status: result.status });
  return payload;
}
function setSession(value) {
  token = value;
  if (token) sessionStorage.setItem('nexus-token', token);
  else { sessionStorage.removeItem('nexus-token'); user = undefined; }
}
function authLinks() {
  account.innerHTML = user ? `${user.role === 'admin' ? '<a href="#admin">Organizar</a>' : '<a href="#equipos">Mis equipos</a>'}
    <a href="#inscripciones">Inscripciones</a><button type="button" class="button" id="logout">Salir</button>` :
    '<a href="#login">Iniciar sesión</a>' + button('registro','Crear cuenta',true);
  document.querySelector('#logout')?.addEventListener('click', () => {
    setSession(undefined);
    go('inicio');
  });
}
function go(route) {
  if (location.hash === '#' + route) render();
  else location.hash = route;
}
function formHTML(id, fields, label) {
  return `<form id="${id}">${fields}${submit(label)}</form>`;
}
function bindForm(id, action) {
  const form = document.getElementById(id);
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    const message = form.querySelector('.message');
    const submitButton = form.querySelector('button');
    message.textContent = '';
    submitButton.disabled = true;
    try { await action(Object.fromEntries(new FormData(form))); }
    catch (error) { message.textContent = error.message; }
    finally { submitButton.disabled = false; }
  });
}
function removeButton(path, label) {
  return `<button type="button" class="button danger" aria-label="${label}" data-delete="${path}">🗑 ${label}</button>`;
}
function bindDeletes() {
  document.querySelectorAll('[data-delete]').forEach(control => control.addEventListener('click', async () => {
    if (!window.confirm('¿Confirmas que quieres eliminar este registro?')) return;
    try { await api(control.dataset.delete, 'DELETE'); render(); }
    catch (error) { window.alert(error.message); }
  }));
}
async function home() {
  const { items } = await api('events?kind=torneo&status=abierto&size=3');
  const featured = items[0];
  return `<section class="hero"><div><div class="label">COMPITE. CONECTA. SUPERA TU NIVEL.</div>
    <h1>Tu próxima victoria empieza en NEXUS.</h1><p>Torneos y scrims para equipos que quieren ir más allá.</p>
    ${button('torneos','→ Explorar torneos',true)}</div>
    ${featured ? `<aside><div class="label">PRÓXIMO TORNEO</div><h2>${escape(featured.name)}</h2>
    <p>${escape(featured.category)} · ${featured.format}</p><div class="actions spread">
    <small>${escape(dateFor(featured.date))}</small><span class="badge">${seatLabel(featured)}</span></div></aside>` : ''}</section>
    <div class="section-head"><h2>Torneos destacados</h2><a href="#torneos">Ver todos los torneos →</a></div>${cards(items)}
    <div class="section-head"><h2>Elige tu arena</h2></div><div class="grid categories">${categories.map(game => `
      <a class="panel" href="#torneos?category=${game.id}"><strong>${escape(game.name)}</strong><small>Ver torneos →</small></a>`).join('')}</div>`;
}
async function catalog(route, query) {
  const params = new URLSearchParams(query);
  const filters = new URLSearchParams(params);
  if (route !== 'admin') filters.set('kind', route === 'scrims' ? 'scrim' : 'torneo');
  const results = await api('events?' + filters);
  function pageLink(page,label) {
    const values = new URLSearchParams(params);
    values.set('page',page);
    return button(route + '?' + escape(values.toString()),label);
  }
  const title = { torneos:'Torneos', scrims:'Scrims', admin:'Administrar eventos' }[route];
  const rows = results.items.map(item => `<article class="panel row"><div><strong>${escape(item.name)}</strong>
    <p class="muted">${escape(item.category)} · ${escape(dateFor(item.date))} · ${seatLabel(item)}</p></div><div class="actions">
    ${button('evento/' + item.id,'Ver detalle')}${button('editar/' + item.id,'✎ Editar')}
    ${removeButton('events/' + item.id,'Borrar')}</div></article>`).join('');
  return `<div class="section-head"><h1>${title}</h1>${route === 'admin' ?
    '<div class="actions">' + button('usuarios','Usuarios') + button('categorias','Categorías') + button('crear','Crear evento',true) + '</div>' : ''}</div>
    <form class="filters" id="search">${field('Buscar','q','search',params.get('q'),'maxlength="100"')}
    ${selector('Juego','category','<option value="">Todos</option>' + games(params.get('category'))).replace('required','')}
    ${selector('Estado','status','<option value="">Todos</option>' + options(states.map(state => [state,labelFor(state)]),params.get('status'))).replace('required','')}
    ${submit('Buscar')}</form>
    ${route === 'admin' ? '<div class="stack">' + (rows || '<p>Sin resultados.</p>') + '</div>' : cards(results.items)}
    <div class="actions pagination">${results.page > 1 ? pageLink(results.page - 1,'← Anterior') : ''}
    <span class="muted">Página ${results.page} de ${results.pages} · ${results.total} eventos</span>
    ${results.page < results.pages ? pageLink(results.page + 1,'Siguiente →') : ''}</div>`;
}
async function eventDetail(id) {
  const item = await api('events/' + id);
  let action = '';
  if (user?.role === 'admin') action = '<div class="actions">' + button('editar/' + id,'✎ Editar') +
    button('inscripciones?event=' + id,'Ver inscripciones') + '</div>';
  else if (item.status === 'abierto' && item.seats > 0 && Date.parse(item.date) > Date.now()) {
    if (!user) action = button('login','Inicia sesión para inscribirte',true);
    else {
      const teams = (await api('teams')).filter(team => team.category_id === item.category_id);
      action = teams.length ? formHTML('checkin', selector('Equipo','team_id',options(teams.map(team => [team.id,team.name]))),'Revisar alineación') :
        `<p>Crea un equipo de ${escape(item.category)} para inscribirte.</p>${button('equipos','Mis equipos',true)}`;
    }
  }
  return `<article class="card detail">${banner(item)}<section><h1>${escape(item.name)}</h1>
    <p>${escape(item.kind)} · ${escape(item.format)} · ${escape(dateFor(item.date))}</p>
    <p class="badge">${seatLabel(item)}</p>${action}</section></article>`;
}
async function eventForm(id) {
  const item = id ? await api('events/' + id) : {};
  const local = item.date ? new Date(Date.parse(item.date) - new Date(item.date).getTimezoneOffset() * 60000).toISOString().slice(0,23) : '';
  const fields = field('Nombre','name','text',item.name,'required minlength="2" maxlength="80"') +
    selector('Juego','category_id',games(item.category_id)) +
    selector('Tipo','kind',options([['torneo','Torneo'],['scrim','Scrim']], item.kind)) +
    selector('Formato','format',options(['5v5','3v3','1v1'].map(x=>[x,x]),item.format)) +
    field('Cupo de equipos','capacity','number',item.capacity ?? 16,'required min="2" max="500"') +
    field('Fecha y hora','date','datetime-local',local,'required step="0.001"') +
    selector('Estado','status',options(states.map(x=>[x,labelFor(x)]),item.status)) +
    field('URL del banner (opcional)','image','text',item.image,'maxlength="500"');
  return `<section class="panel form-panel"><h1>${id ? 'Editar evento' : 'Crear evento'}</h1>${formHTML('eventForm',fields,'Guardar')}</section>`;
}
async function teams() {
  const rows = (await api('teams')).map(team => `<article class="panel row"><div><strong>${escape(team.name)} [${escape(team.tag)}]</strong>
    <p class="muted">${escape(team.category)}</p></div><div class="actions">${button('equipo/' + team.id,'✎ Editar y ver alineación')}
    ${removeButton('teams/' + team.id,'Borrar')}</div></article>`).join('');
  return `<h1>Mis equipos</h1><div class="stack">${rows || '<p>Todavía no tienes equipos.</p>'}</div>
    <section class="panel form-panel"><h2>Crear equipo</h2>${formHTML('teamForm',teamFields() +
      selector('Juego','category_id',games()),'Crear equipo')}</section>`;
}
function teamFields(team = {}) {
  return field('Nombre','name','text',team.name,'required minlength="2" maxlength="60"') +
    field('Tag','tag','text',team.tag,'required minlength="2" maxlength="8"');
}
async function teamDetail(id) {
  const team = await api('teams/' + id);
  const rows = team.members.map(member => `<article class="panel row"><strong>${escape(member.name)}</strong>
    ${formHTML('member-' + member.id,selector('Posición','role',options(roles,member.role)),'✎ Guardar')}
    ${member.email === user.email ? '' : removeButton('members/' + member.id,'Quitar')}</article>`).join('');
  return `<h1>${escape(team.name)}</h1><section class="panel form-panel">${formHTML('teamForm',teamFields(team),'Guardar equipo')}</section>
    <h2>Alineación</h2><div class="stack">${rows}</div><section class="panel form-panel"><h2>Agregar integrante registrado</h2>
    ${formHTML('addMember',field('Correo','email','email','','required') + selector('Posición','role',options(roles)),'Agregar')}</section>`;
}
async function checkin(eventId, teamId) {
  const [event,team] = await Promise.all([api('events/' + eventId),api('teams/' + teamId)]);
  return `<section class="panel form-panel"><h1>Confirmar inscripción</h1><p>${escape(team.name)} → ${escape(event.name)}</p>
    <ul>${team.members.map(member => `<li>${escape(member.name)} · ${escape(member.role)}</li>`).join('')}</ul>
    ${formHTML('confirm', '', 'Enviar solicitud')}</section>`;
}
async function registrations(query) {
  const admin = user.role === 'admin';
  const [rows, myTeams] = await Promise.all([api('registrations?' + new URLSearchParams(query)), admin ? [] : api('teams')]);
  return `<h1>Inscripciones</h1>${admin ? `<form id="registrationFilters" class="filters">${['event','team','captain'].map((key,index) =>
    field(['ID de evento','ID de equipo','ID de capitán'][index],key,'number',new URLSearchParams(query).get(key),'min="1"')).join('')}
    ${submit('Filtrar')}</form>` : ''}<div class="stack">${rows.map(row => {
    const next = { pendiente_confirmacion:['aceptado','rechazado'], aceptado:['eliminado','campeon'] }[row.status];
    const edit = admin && next ? selector('Nuevo estado','status',options(next.map(value=>[value,value]))) :
      (!admin && row.status === 'pendiente_confirmacion' ? selector('Cambiar equipo','team_id',options(myTeams.map(t=>[t.id,t.name]),row.team_id)) : '');
    return `<article class="panel row"><div><h3>${escape(row.event)}</h3><p>${escape(row.team)} · ${labelFor(row.status)}</p>
      <small class="muted">Evento ${row.event_id} · Equipo ${row.team_id} · Capitán ${row.captain_id}</small></div>
      ${edit ? formHTML('reg-' + row.id,edit,'✎ Guardar') : ''}
      ${row.status === 'pendiente_confirmacion' ? removeButton('registrations/' + row.id,'Retirar') : ''}</article>`;
  }).join('') || '<p>Sin inscripciones.</p>'}</div>`;
}
async function categoryAdmin() {
  return `<h1>Categorías</h1><div class="stack">${categories.map(game => `<article class="panel row">
    ${formHTML('game-' + game.id,field('Nombre','name','text',game.name,'required minlength="2" maxlength="50"'),'✎ Guardar')}
    ${removeButton('categories/' + game.id,'Borrar')}</article>`).join('')}</div>
    <section class="panel form-panel"><h2>Nueva categoría</h2>
    ${formHTML('newGame',field('Nombre','name','text','','required minlength="2" maxlength="50"'),'Crear')}</section>`;
}
async function users() {
  const rows = await api('users');
  return `<h1>Usuarios</h1><div class="stack">${rows.map(person => `<article class="panel row"><div>
    <strong>${escape(person.name)}</strong><p>${escape(person.email)} · ID ${person.id}</p></div>
    ${person.id === user.id ? 'Organizador' : formHTML('user-' + person.id,
      selector('Rol','role',options([['capitan','Capitán'],['admin','Organizador']],person.role)),'✎ Actualizar')}</article>`).join('')}</div>`;
}
function loginForm(register) {
  const title = register ? 'Crear cuenta' : 'Iniciar sesión';
  return `<section class="panel form-panel"><h1>${title}</h1>${formHTML('authForm',
    (register ? field('Nombre','name','text','','required minlength="2" maxlength="60" autocomplete="name"') : '') +
    field('Correo','email','email','','required autocomplete="email"') +
    field('Contraseña','password','password','',register ?
      'required minlength="8" maxlength="128" autocomplete="new-password"' : 'required autocomplete="current-password"'),title)}</section>`;
}
async function render() {
  const current = ++navigation;
  const [pathname,query] = (location.hash.slice(1) || 'inicio').split('?');
  const [route,id,extra] = pathname.split('/');
  app.innerHTML = '<p class="muted" role="status">Cargando…</p>';
  try {
    if (token && !user) {
      try { user = await api('auth/me'); }
      catch (error) { if (error.status !== 401) throw error; setSession(undefined); }
    }
    authLinks();
    categories = await api('categories');
    const adminRoutes = ['admin','crear','editar','categorias','usuarios'];
    if ((adminRoutes.includes(route) || ['equipos','equipo','inscripciones','confirmar'].includes(route)) && !user)
      return go('login');
    if (adminRoutes.includes(route) && user.role !== 'admin')
      throw Object.assign(new Error('Necesitas permiso de organizador.'), { status:403 });
    let html;
    switch (route) {
      case 'inicio': html = await home(); break;
      case 'torneos': case 'scrims': case 'admin': html = await catalog(route,query); break;
      case 'evento': html = await eventDetail(id); break;
      case 'crear': case 'editar': html = await eventForm(id); break;
      case 'equipos': html = await teams(); break;
      case 'equipo': html = await teamDetail(id); break;
      case 'confirmar': html = await checkin(id,extra); break;
      case 'inscripciones': html = await registrations(query); break;
      case 'categorias': html = await categoryAdmin(); break;
      case 'usuarios': html = await users(); break;
      case 'login': case 'registro': html = loginForm(route === 'registro'); break;
      default: throw Object.assign(new Error('La página no existe.'), { status:404 });
    }
    if (current !== navigation) return;
    app.innerHTML = html;
    bindDeletes();
    bindForm('search', data => go(route + '?' + new URLSearchParams(Object.entries(data).filter(([,v]) => v.trim()))));
    bindForm('registrationFilters', data => go('inscripciones?' + new URLSearchParams(Object.entries(data).filter(([,v]) => v))));
    bindForm('authForm', async data => {
      if (route === 'registro') await api('auth/register','POST',data);
      setSession((await api('auth/login','POST',data)).token);
      user = await api('auth/me');
      go(user.role === 'admin' ? 'admin' : 'inicio');
    });
    bindForm('eventForm', async data => {
      data.date = new Date(data.date).toISOString();
      const saved = await api(id ? 'events/' + id : 'events', id ? 'PUT' : 'POST',data);
      go('evento/' + saved.id);
    });
    bindForm('teamForm', async data => {
      const saved = await api(id ? 'teams/' + id : 'teams', id ? 'PUT' : 'POST',data);
      go('equipo/' + saved.id);
    });
    bindForm('addMember', async data => { await api('members','POST',{ ...data, team_id:id }); render(); });
    bindForm('checkin', data => go('confirmar/' + id + '/' + data.team_id));
    bindForm('confirm', async () => { await api('registrations','POST',{ event_id:id, team_id:extra }); go('inscripciones'); });
    bindForm('newGame', async data => { await api('categories','POST',data); render(); });
    for (const [prefix,endpoint,method] of [['member','members','PUT'],['reg','registrations','PUT'],
      ['game','categories','PUT'],['user','users','PATCH']]) {
      document.querySelectorAll('form[id^="' + prefix + '-"]').forEach(form => bindForm(form.id,async data => {
        await api(endpoint + '/' + form.id.split('-')[1], method,data);
        render();
      }));
    }
  } catch (error) {
    if (current !== navigation) return;
    if (error.status === 401 && token) { setSession(undefined); return go('login'); }
    app.innerHTML = `<section class="panel"><h1>${error.status === 404 ? 'Página no encontrada' : 'No pudimos cargar la página'}</h1>
      <p>${escape(error.message)}</p>${button('inicio','Volver al inicio',true)}</section>`;
  }
}
addEventListener('hashchange', () => { window.scrollTo(0,0); render(); });
render();
