// Teste de fumaça: sobe o servidor local (API = functions/routes.mjs com banco
// em memória), exercita os fluxos principais e desliga. Com SMOKE_TARGET
// (ex.: https://app.exemplo.com) testa um ambiente já publicado.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket as WsClient } from 'ws';

const TARGET = String(process.env.SMOKE_TARGET || '').replace(/\/+$/, '');
const PORT = Number(process.env.SMOKE_PORT) || 3179;
const BASE = TARGET || `http://127.0.0.1:${PORT}`;
const API = TARGET || `${BASE}/functions/v1/app`;
const ADMIN_EMAIL = 'studio@anapaulasouza.com.br';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD || 'smoke-admin-2026';

let server;
let output = '';

function startServer() {
  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(PORT), ANAPAULA_ADMIN_PASSWORD: ADMIN_PASSWORD },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', chunk => { output += chunk; });
  server.stderr.on('data', chunk => { output += chunk; });
  server.on('exit', code => {
    if (code && code !== 0) output += `\n[servidor encerrou com código ${code}]`;
  });
}

async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${API}/api/site`);
      if (res.ok) return;
    } catch { /* ainda subindo */ }
    await sleep(250);
  }
  throw new Error('O servidor não respondeu em 20s.');
}

async function call(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const setCookie = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie().map(entry => entry.split(';')[0]).join('; ')
    : res.headers.get('set-cookie')?.split(';')[0] || '';
  return { status: res.status, data, cookie: setCookie || cookie };
}

async function page(path) {
  return fetch(BASE + path);
}

function isoAddDays(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

async function book({ name, phone, serviceId }) {
  for (let days = 1; days <= 10; days += 1) {
    const date = isoAddDays(days);
    const availability = await call(`/api/availability?date=${date}&serviceId=${serviceId}`);
    if (availability.status !== 200 || availability.data.closed || !availability.data.slots.length) continue;
    const res = await call('/api/appointments', {
      method: 'POST',
      body: { name, phone, serviceId, date, time: availability.data.slots[0], notes: 'Teste automatizado' }
    });
    assert.equal(res.status, 201, `agendamento falhou: ${JSON.stringify(res.data)}`);
    return res.data;
  }
  throw new Error('nenhum dia aberto nos próximos 10 dias para agendar');
}

function connectLive(cookie) {
  return new Promise((resolve, reject) => {
    const socket = new WsClient(`ws://127.0.0.1:${PORT}/api/live`, { headers: { cookie } });
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function waitLive(socket, type, timeout = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`sem evento ${type} no WebSocket`)), timeout);
    const onMessage = raw => {
      let data;
      try { data = JSON.parse(raw.toString()); } catch { return; }
      if (data.type !== type) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(data);
    };
    socket.on('message', onMessage);
  });
}

async function main() {
  if (!TARGET) {
    startServer();
    await waitForServer();
  }

  for (const path of ['/', '/admin.html', '/agendar.html', '/minha-conta.html', '/controle.html']) {
    const res = await page(path);
    assert.equal(res.status, 200, `${path} não abriu`);
  }

  const site = await call('/api/site');
  assert.equal(site.status, 200);
  assert.ok(site.data.services.length > 0, 'seed sem serviços');
  assert.ok(site.data.business.depositPercent > 0);
  assert.ok(site.data.business.pixKey, 'site sem chave Pix');

  const login = await call('/api/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  assert.equal(login.status, 200, `login do painel falhou: ${JSON.stringify(login.data)}`);
  assert.ok(login.cookie, 'login não retornou cookie de sessão');
  const adminCookie = login.cookie;

  for (const path of ['/api/admin/overview', '/api/admin/clients', '/api/admin/services', '/api/admin/finance', '/api/admin/reminders', '/api/admin/maintenance']) {
    const res = await call(path, { cookie: adminCookie });
    assert.equal(res.status, 200, `${path} falhou: ${JSON.stringify(res.data)}`);
  }

  const settings = await call('/api/admin/settings', { cookie: adminCookie });
  assert.equal(settings.status, 200);
  assert.match(settings.data.settings.whatsappDisplay, /^\(\d{2}\) /);

  const saved = await call('/api/admin/settings', {
    method: 'PATCH',
    cookie: adminCookie,
    body: {
      whatsapp: '(11) 98888-7777',
      email: 'contato@anapaulasouza.com.br',
      instagram: 'https://instagram.com/studio.ana.paula.teste',
      address: 'Rua das Flores, 123 · Vila Velha, ES',
      pixKey: 'pix@anapaulasouza.com.br',
      pixName: 'Ana Paula Souza',
      pixCity: 'Vila Velha',
      depositPercent: 40
    }
  });
  assert.equal(saved.status, 200, `salvar contato falhou: ${JSON.stringify(saved.data)}`);
  assert.equal(saved.data.settings.whatsapp, '5511988887777');
  assert.equal(saved.data.settings.instagram, 'studio.ana.paula.teste');
  assert.equal(saved.data.settings.pixKey, 'pix@anapaulasouza.com.br');
  assert.equal(saved.data.settings.pixName, 'ANA PAULA SOUZA');
  assert.equal(saved.data.settings.pixCity, 'VILA VELHA');
  assert.equal(saved.data.settings.depositPercent, 40);

  const siteAfter = await call('/api/site');
  assert.equal(siteAfter.data.business.whatsapp, '5511988887777');
  assert.equal(siteAfter.data.business.email, 'contato@anapaulasouza.com.br');
  assert.equal(siteAfter.data.business.instagram, 'studio.ana.paula.teste');
  assert.equal(siteAfter.data.business.address, 'Rua das Flores, 123 · Vila Velha, ES');
  assert.equal(siteAfter.data.business.pixKey, 'pix@anapaulasouza.com.br');
  assert.equal(siteAfter.data.business.depositPercent, 40);

  const badPercent = await call('/api/admin/settings', { method: 'PATCH', cookie: adminCookie, body: { depositPercent: 250 } });
  assert.equal(badPercent.status, 400, 'percentual de sinal fora da faixa deveria ser recusado');

  const badPhone = await call('/api/admin/settings', { method: 'PATCH', cookie: adminCookie, body: { whatsapp: '123' } });
  assert.equal(badPhone.status, 400, 'WhatsApp inválido deveria ser recusado');
  const badEmail = await call('/api/admin/settings', { method: 'PATCH', cookie: adminCookie, body: { email: 'sem-arroba' } });
  assert.equal(badEmail.status, 400, 'E-mail inválido deveria ser recusado');
  const clientSettings = await call('/api/admin/settings');
  assert.equal(clientSettings.status, 401, 'contato do site não pode ser lido sem login de admin');

  const statusAnon = await call('/api/admin/site-status');
  assert.equal(statusAnon.status, 401, 'estado do site não pode ser lido sem login de admin');
  const statusOn = await call('/api/admin/site-status', { cookie: adminCookie });
  assert.equal(statusOn.status, 200);
  assert.equal(statusOn.data.offline, false, 'o site deveria estar no ar por padrão');
  try {
    const off = await call('/api/admin/site-status', { method: 'POST', cookie: adminCookie, body: { offline: true } });
    assert.equal(off.status, 200, `desligar o site falhou: ${JSON.stringify(off.data)}`);
    assert.equal(off.data.offline, true);
    for (const path of ['/', '/agendar.html', '/minha-conta.html']) {
      const res = await page(path);
      const html = await res.text();
      assert.equal(res.status, 200, `${path} não abriu com o site desligado`);
      assert.match(html, /Estamos fora do ar agora/, `${path} deveria mostrar o aviso de manutenção`);
    }
    for (const path of ['/admin', '/controle']) {
      const res = await page(path);
      const html = await res.text();
      assert.equal(res.status, 200, `${path} deveria continuar aberto com o site desligado`);
      assert.doesNotMatch(html, /Estamos fora do ar agora/, `${path} não deveria virar aviso de manutenção`);
    }

    const offlineService = site.data.services[0].id;
    const blockedBooking = await call('/api/appointments', {
      method: 'POST',
      body: { name: 'Site Desligado', phone: '21977774444', serviceId: offlineService, date: isoAddDays(3), time: '10:00' }
    });
    assert.equal(blockedBooking.status, 503, 'agendamento aberto com o site desligado');
    assert.equal(blockedBooking.data.offline, true);
    const blockedAvailability = await call(`/api/availability?date=${isoAddDays(3)}&serviceId=${offlineService}`);
    assert.equal(blockedAvailability.status, 503, 'disponibilidade aberta com o site desligado');
    const blockedAccount = await call('/api/my/appointments', { method: 'POST', body: { name: 'Site Desligado', phone: '21977774444' } });
    assert.equal(blockedAccount.status, 503, 'área da cliente aberta com o site desligado');

    const panelStillOpen = await call('/api/admin/overview', { cookie: adminCookie });
    assert.equal(panelStillOpen.status, 200, 'painel deveria seguir funcionando com o site desligado');
    const catalogStillOpen = await call('/api/site');
    assert.equal(catalogStillOpen.status, 200, 'catálogo continua lendo para o painel');
  } finally {
    const back = await call('/api/admin/site-status', { method: 'POST', cookie: adminCookie, body: { offline: false } });
    assert.equal(back.status, 200, 'religar o site falhou');
    assert.equal(back.data.offline, false);
  }
  const reopened = await call(`/api/availability?date=${isoAddDays(3)}&serviceId=${site.data.services[0].id}`);
  assert.equal(reopened.status, 200, 'disponibilidade deveria voltar ao religar');
  const restored = await page('/');
  const restoredHtml = await restored.text();
  assert.equal(restored.status, 200);
  assert.doesNotMatch(restoredHtml, /Estamos fora do ar agora/, 'o site deveria voltar ao normal após religar');

  const identity = { name: 'Teste Automatizado Silva', phone: '21977776666' };
  const serviceId = site.data.services[0].id;
  const booking = await book({ ...identity, serviceId });
  assert.ok(booking.appointment?.id, 'agendamento sem id');
  assert.ok(String(booking.pix?.payload || '').startsWith('000201'), 'PIX inválido na resposta do agendamento');
  assert.equal(booking.pix.pixKey, 'pix@anapaulasouza.com.br');
  assert.equal(booking.appointment.deposit_amount, Math.round(site.data.services[0].price * 40) / 100, 'sinal não usou o percentual salvo');

  const live = await connectLive(adminCookie);
  const liveEvent = waitLive(live, 'appointment:created');
  await book({ name: 'Teste Tempo Real', phone: '21977775555', serviceId });
  const event = await liveEvent;
  assert.match(event.message, /Teste Tempo Real/, 'WebSocket não entregou o evento do agendamento');
  live.close();

  const wrongName = await call('/api/my/appointments', {
    method: 'POST',
    body: { name: 'Outra Pessoa', phone: identity.phone }
  });
  assert.equal(wrongName.status, 404, 'nome diferente deveria ser recusado');

  const mine = await call('/api/my/appointments', { method: 'POST', body: identity });
  assert.equal(mine.status, 200);
  assert.ok(mine.data.appointments.some(row => row.id === booking.appointment.id), 'agendamento não apareceu para a cliente');

  const pix = await call(`/api/deposit/${booking.appointment.id}/pix`, { method: 'POST', body: identity });
  assert.equal(pix.status, 200);
  assert.ok(String(pix.data.payload).startsWith('000201'), 'payload Pix inválido');

  const reported = await call(`/api/my/appointments/${booking.appointment.id}/deposit`, { method: 'POST', body: identity });
  assert.equal(reported.status, 200);
  assert.equal(reported.data.appointment.deposit_status, 'informado');

  const dayAppointments = await call(`/api/admin/appointments?from=${booking.appointment.date}&to=${booking.appointment.date}`, { cookie: adminCookie });
  assert.equal(dayAppointments.status, 200);
  assert.ok(dayAppointments.data.appointments.some(row => row.id === booking.appointment.id), 'agendamento não apareceu no painel');

  const confirmed = await call(`/api/admin/appointments/${booking.appointment.id}`, {
    method: 'PATCH', cookie: adminCookie, body: { status: 'confirmado' }
  });
  assert.equal(confirmed.status, 200, `confirmação falhou: ${JSON.stringify(confirmed.data)}`);
  assert.equal(confirmed.data.appointment.status, 'confirmado');

  const removedAppt = await call(`/api/admin/appointments/${booking.appointment.id}`, { method: 'DELETE', cookie: adminCookie });
  assert.equal(removedAppt.status, 200, `exclusão de agendamento falhou: ${JSON.stringify(removedAppt.data)}`);
  const afterDelete = await call(`/api/admin/appointments?date=${booking.appointment.date}`, { cookie: adminCookie });
  assert.ok(!afterDelete.data.appointments.some(row => row.id === booking.appointment.id), 'agendamento excluído não deveria aparecer na agenda');

  const unauthorized = await call('/api/admin/overview');
  assert.equal(unauthorized.status, 401, 'rota de admin acessível sem login');

  const registerGone = await call('/api/auth/register', { method: 'POST', body: {} });
  assert.equal(registerGone.status, 404, 'cadastro de cliente com senha não deveria existir');

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const sign = await call('/api/admin/portfolio/sign', { method: 'POST', cookie: adminCookie, body: { type: 'image/png', size: png.length } });
  assert.equal(sign.status, 201, `assinatura do upload falhou: ${JSON.stringify(sign.data)}`);
  const upload = await fetch(`${BASE}${sign.data.signedUrl}`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png });
  assert.ok(upload.ok, 'upload da foto de teste falhou');
  const portfolioPost = await call('/api/admin/portfolio', {
    method: 'POST', cookie: adminCookie,
    body: { id: sign.data.id, path: sign.data.path, size: png.length, title: 'Teste de categoria', category: 'Sobrancelhas & Design' }
  });
  assert.equal(portfolioPost.status, 201, `publicação no portfólio falhou: ${JSON.stringify(portfolioPost.data)}`);
  assert.equal(portfolioPost.data.item.category, 'sobrancelhas-design', 'categoria nova deveria ser normalizada');
  const photoEdited = await call(`/api/admin/portfolio/${sign.data.id}`, {
    method: 'PATCH', cookie: adminCookie,
    body: { title: 'Teste editado', description: 'Descrição editada', category: 'Manicure' }
  });
  assert.equal(photoEdited.status, 200, `edição da foto falhou: ${JSON.stringify(photoEdited.data)}`);
  assert.equal(photoEdited.data.item.title, 'Teste editado');
  assert.equal(photoEdited.data.item.description, 'Descrição editada');
  assert.equal(photoEdited.data.item.category, 'manicure');
  const photoBack = await call(`/api/admin/portfolio/${sign.data.id}`, {
    method: 'PATCH', cookie: adminCookie, body: { category: 'sobrancelhas-design' }
  });
  assert.equal(photoBack.status, 200, 'edição de categoria da foto falhou');
  const siteWithPortfolio = await call('/api/site');
  assert.ok(siteWithPortfolio.data.portfolio.some(item => item.category === 'sobrancelhas-design'), 'categoria nova deveria aparecer no site');

  const sign2 = await call('/api/admin/portfolio/sign', { method: 'POST', cookie: adminCookie, body: { type: 'image/png', size: png.length } });
  assert.equal(sign2.status, 201, 'assinatura do segundo upload falhou');
  await fetch(`${BASE}${sign2.data.signedUrl}`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png });
  const secondPost = await call('/api/admin/portfolio', {
    method: 'POST', cookie: adminCookie,
    body: { id: sign2.data.id, path: sign2.data.path, size: png.length, title: 'Foto reordenada', category: 'Manicure' }
  });
  assert.equal(secondPost.status, 201, `segunda publicação falhou: ${JSON.stringify(secondPost.data)}`);
  const reordered = await call('/api/admin/portfolio/order', {
    method: 'PUT', cookie: adminCookie,
    body: { ids: [sign2.data.id, sign.data.id] }
  });
  assert.equal(reordered.status, 200, `reordenação falhou: ${JSON.stringify(reordered.data)}`);
  const adminAfterOrder = await call('/api/admin/portfolio', { cookie: adminCookie });
  assert.equal(String(adminAfterOrder.data.portfolio[0].id), sign2.data.id, 'primeira foto deveria ser a reordenada');
  assert.equal(String(adminAfterOrder.data.portfolio[1].id), sign.data.id, 'segunda foto deveria ser a anterior');
  const siteAfterOrder = await call('/api/site');
  assert.equal(String(siteAfterOrder.data.portfolio[0].id), sign2.data.id, 'site deveria mostrar primeiro a foto reordenada');

  const catAdded = await call('/api/admin/portfolio/categories', { method: 'POST', cookie: adminCookie, body: { name: 'Design de Olhar' } });
  assert.equal(catAdded.status, 201, `criação de categoria falhou: ${JSON.stringify(catAdded.data)}`);
  assert.ok(catAdded.data.categories.includes('design-de-olhar'), 'categoria criada deveria entrar na lista');
  const catRenamed = await call('/api/admin/portfolio/categories', { method: 'PATCH', cookie: adminCookie, body: { from: 'design-de-olhar', to: 'Sobrancelhas' } });
  assert.equal(catRenamed.status, 200, `renomeio de categoria falhou: ${JSON.stringify(catRenamed.data)}`);
  assert.ok(catRenamed.data.categories.includes('sobrancelhas') && !catRenamed.data.categories.includes('design-de-olhar'), 'renomeio deveria trocar a chave');
  const catRemoved = await call('/api/admin/portfolio/categories/sobrancelhas', { method: 'DELETE', cookie: adminCookie });
  assert.equal(catRemoved.status, 200, `exclusão de categoria falhou: ${JSON.stringify(catRemoved.data)}`);
  assert.ok(!catRemoved.data.categories.includes('sobrancelhas'), 'categoria excluída deveria sair da lista');
  const catWithPhotos = await call('/api/admin/portfolio/categories/sobrancelhas-design', { method: 'DELETE', cookie: adminCookie });
  assert.equal(catWithPhotos.status, 200, `exclusão de categoria com fotos falhou: ${JSON.stringify(catWithPhotos.data)}`);
  assert.equal(catWithPhotos.data.moved, 1, 'a foto deveria ser movida para outra categoria');
  const siteAfterMove = await call('/api/site');
  assert.ok(siteAfterMove.data.portfolio.some(item => item.category === catWithPhotos.data.movedTo), 'foto movida deveria aparecer na categoria de destino');
  await call(`/api/admin/portfolio/${sign.data.id}`, { method: 'DELETE', cookie: adminCookie });
  await call(`/api/admin/portfolio/${sign2.data.id}`, { method: 'DELETE', cookie: adminCookie });

  const passChanged = await call('/api/admin/settings', { method: 'PATCH', cookie: adminCookie, body: { adminPassword: 'nova-senha-2026' } });
  assert.equal(passChanged.status, 200, `troca de senha falhou: ${JSON.stringify(passChanged.data)}`);
  const relogin = await call('/api/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: 'nova-senha-2026' } });
  assert.equal(relogin.status, 200, 'login com a nova senha falhou');
  const oldLogin = await call('/api/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  assert.equal(oldLogin.status, 401, 'senha antiga deveria ser recusada');

  const badAccessEmail = await call('/api/admin/settings', { method: 'PATCH', cookie: adminCookie, body: { adminEmail: 'sem-arroba' } });
  assert.equal(badAccessEmail.status, 400, 'e-mail de acesso inválido deveria ser recusado');
  const emailChanged = await call('/api/admin/settings', { method: 'PATCH', cookie: adminCookie, body: { adminEmail: 'acesso@studio-teste.com' } });
  assert.equal(emailChanged.status, 200, `troca de e-mail falhou: ${JSON.stringify(emailChanged.data)}`);
  const newEmailLogin = await call('/api/auth/login', { method: 'POST', body: { email: 'acesso@studio-teste.com', password: 'nova-senha-2026' } });
  assert.equal(newEmailLogin.status, 200, 'login com o novo e-mail falhou');
  const oldEmailLogin = await call('/api/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: 'nova-senha-2026' } });
  assert.equal(oldEmailLogin.status, 401, 'e-mail antigo deveria ser recusado');

  console.log('OK — roteiro completo passou (site, agenda sem login, Pix, painel, tempo real).');
}

main()
  .catch(error => {
    console.error(error);
    if (output) console.error('\n--- saída do servidor ---\n' + output);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (server && server.exitCode === null) {
      const closed = new Promise(resolve => server.once('exit', resolve));
      server.kill();
      await closed;
    }
  });
