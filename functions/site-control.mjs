// Disponibilidade do site para as clientes: quando desligado, as páginas públicas
// mostram um aviso de manutenção e nada novo pode ser agendado. O painel (/admin,
// /controle) continua aberto e nenhum dado é apagado — ao religar, tudo volta
// exatamente como estava.

const SETTING_KEY = 'siteDisabled';

export const CLIENT_PAGES = new Set([
  '/',
  '/index.html',
  '/agendar',
  '/agendar.html',
  '/minha-conta',
  '/minha-conta.html',
  '/entrar',
  '/entrar.html'
]);

export function normalizePath(pathname) {
  const value = String(pathname || '/').toLowerCase();
  return value.replace(/\/+$/, '') || '/';
}

export function isClientPage(pathname) {
  return CLIENT_PAGES.has(normalizePath(pathname));
}

// Agendar, área da cliente e Pix: com o site desligado nada novo entra,
// mesmo em aba que já estava aberta. O painel usa /api/admin/* e não é afetado.
const CLIENT_APIS = [
  /^\/api\/appointments$/,
  /^\/api\/availability$/,
  /^\/api\/my(\/|$)/,
  /^\/api\/deposit(\/|$)/
];

export function isClientApi(path) {
  return CLIENT_APIS.some(pattern => pattern.test(path));
}

export async function sitePresence(db) {
  const stored = await db.from('settings').select('key,value').limit(50);
  const map = Object.fromEntries((stored.data || []).map(row => [row.key, row.value]));
  return { offline: map[SETTING_KEY] === '1', whatsapp: map.whatsapp || '' };
}

export async function setSiteOffline(db, disabled) {
  const value = disabled ? '1' : '0';
  const stored = await db.from('settings').select('key,value').eq('key', SETTING_KEY).limit(1);
  if ((stored.data || []).length) await db.from('settings').update({ value }).eq('key', SETTING_KEY);
  else await db.from('settings').insert({ key: SETTING_KEY, value });
  return value === '1';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function digits(value) {
  return String(value || '').replace(/\D/g, '');
}

export function offlinePage({ whatsapp = '' } = {}) {
  const phone = digits(whatsapp);
  const button = phone
    ? `<a class="wa" href="https://wa.me/${escapeHtml(phone)}" target="_blank" rel="noopener">Falar no WhatsApp</a>`
    : '';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<title>Studio Ana Paula Souza — momentaneamente fora do ar</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; min-height: 100dvh;
    display: grid; place-items: center; padding: 24px;
    background: #fbf6f2; color: #3c2435;
    font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
  }
  .card {
    width: 100%; max-width: 460px; text-align: center;
    background: #fff; border: 1px solid #ecdfd8; border-radius: 24px;
    padding: 40px 28px; box-shadow: 0 18px 44px rgba(60, 36, 53, .08);
  }
  .mark {
    width: 62px; height: 62px; margin: 0 auto 18px; border-radius: 20px;
    display: grid; place-items: center; background: #3c2435; color: #f7eae2;
    font-family: Georgia, 'Times New Roman', serif; font-size: 30px;
  }
  h1 { margin: 0 0 10px; font-size: 23px; font-weight: 600; letter-spacing: -.01em; }
  p { margin: 0; font-size: 15px; line-height: 1.6; color: #5d4656; }
  .wa {
    display: inline-block; margin-top: 24px; padding: 13px 22px; border-radius: 999px;
    background: #b8526f; color: #fff; text-decoration: none; font-size: 14.5px; font-weight: 600;
  }
  .wa:hover { background: #a34560; }
  .foot { margin-top: 26px; font-size: 12.5px; color: #a795a0; }
</style>
</head>
<body>
  <main class="card">
    <div class="mark">A</div>
    <h1>Estamos fora do ar agora</h1>
    <p>O site do Studio Ana Paula Souza está em manutenção momentânea. Agendamentos e contato voltam em breve — nenhum dado foi perdido.</p>
    ${button}
    <p class="foot">Studio Ana Paula Souza</p>
  </main>
</body>
</html>`;
}