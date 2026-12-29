// Recorrido en un navegador real con datos en memoria. Requiere: npx playwright install chromium
import { createServer } from 'vite';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, statSync } from 'node:fs';

const server = await createServer({ configFile: 'tests/e2e/vite.config.js', server: { port: 5199 }, logLevel: 'error' });
await server.listen();
mkdirSync('dist-test/shots', { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'error de digitación' : undefined));

const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const modal = () => page.getByRole('dialog');
const field = (label, scope = modal()) => scope.locator('label').filter({ has: page.locator(`span:text-is("${label}")`) }).locator('input,select');
const nav = (name) => page.locator('aside').getByRole('link', { name, exact: true }).click();
const signIn = async (user, password) => {
  await field('Usuario o correo', page).fill(user);
  await field('Contraseña', page).fill(password);
  await btn('Entrar').click();
};
const signOut = () => btn('Cerrar sesión', page.locator('aside')).click();
const gone = () => modal().waitFor({ state: 'detached' });
const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date(Date.now() + n * 86400000));

await page.goto('http://localhost:5199/#instalar');
await field('Código de instalación', page).fill('codigo-de-prueba-123');
await field('Nombre completo', page).fill('Laura Dueña');
await field('Correo', page).fill('laura@x.com');
await field('Usuario', page).fill('laura');
await field('Contraseña (mínimo 8)', page).fill('propietaria-1');
await btn('Crear propietario').click();
await page.getByRole('heading', { name: 'Dashboard' }).waitFor();

await nav('Administradores');
for (const [name, user, role] of [['Juan Ríos', 'juan', 'admin'], ['Pedro Gil', 'pedro', 'cobrador']]) {
  await btn('Agregar administrador', page.locator('main')).click();
  await field('Nombre').fill(name);
  await field('Correo electrónico').fill(user + '@x.com');
  await field('Usuario').fill(user);
  await field('Rol').selectOption(role);
  await field('Contraseña temporal (mínimo 8)').fill('temporal-123');
  await btn('Guardar').click();
  await gone();
}
await signOut();

for (const user of ['pedro', 'juan']) {
  await signIn(user, 'temporal-123');
  await field('Contraseña nueva (mínimo 8)', page).fill('definitiva-123');
  await field('Repetir contraseña', page).fill('definitiva-123');
  await btn('Cambiar contraseña').click();
  await signIn(user, 'definitiva-123');
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
  if (user === 'pedro') await signOut();
}
assert.equal(await page.locator('aside').getByText('Auditoría').count(), 0, 'el administrador no ve Auditoría');

await nav('Clientes');
await btn('Registrar cliente').click();
await field('Nombre completo').fill('Ana Pérez');
await field('Teléfono').fill('6123-4567');
await field('Dirección').fill('San Miguelito, calle 3');
await field('Cobrador asignado').selectOption({ label: 'Pedro Gil' });
await btn('Guardar').click();
await gone();
await page.getByRole('link', { name: 'Ana Pérez' }).click();
for (const [item, total, down, quota, delivered, first] of [['Televisor', '400', '0', '100', day(-40), day(-25)], ['Nevera', '800', '0', '80', day(0), day(10)]]) {
  await btn('Nuevo financiamiento').click();
  await field('Artículo adquirido').fill(item);
  await field('Fecha de entrega').fill(delivered);
  await field('Precio total').fill(total);
  await field('Abono inicial').fill(down);
  await field('Frecuencia de pago').selectOption('cada15');
  await field('Monto de cada cuota').fill(quota);
  await field('Vence la primera cuota').fill(first);
  await btn('Guardar').click();
  await gone();
}

await nav('Pagos y abonos');
await btn('Registrar abono', page.locator('main')).click();
await modal().getByRole('row').filter({ hasText: 'Televisor' }).getByRole('button', { name: 'Elegir' }).click();
await field('Capital abonado').fill('100');
await field('Interés pagado').fill('10');
await field('Referencia del pago bancario (opcional)').fill('ach-778899');
await page.screenshot({ path: 'dist-test/shots/abono.png' });
await modal().getByRole('button', { name: /Guardar abono de \$110\.00/ }).click();
await gone();

await page.getByRole('cell', { name: 'ACH-778899' }).waitFor();

await nav('Cobranza');
await btn('WhatsApp', page.locator('main')).first().click();
const wa = await modal().getByRole('link', { name: 'Abrir WhatsApp' }).getAttribute('href');
assert.match(wa, /^https:\/\/wa\.me\/50761234567\?text=Hola%20Ana/);
await page.screenshot({ path: 'dist-test/shots/whatsapp.png' });
await btn('Cerrar').click();

await nav('Reportes');
for (const [name, ext] of [['Exportar Excel', 'xlsx'], ['Exportar PDF', 'pdf']]) {
  const [download] = await Promise.all([page.waitForEvent('download'), btn(name).click()]);
  await download.saveAs('dist-test/shots/reporte.' + ext);
  assert.ok(statSync('dist-test/shots/reporte.' + ext).size > 2000, ext);
}
await page.screenshot({ path: 'dist-test/shots/reportes.png', fullPage: true });
await signOut();

await signIn('pedro', 'definitiva-123');
await nav('Clientes');
await page.getByRole('link', { name: 'Ana Pérez' }).waitFor();
assert.equal(await btn('Registrar cliente').count(), 0);
assert.equal(await page.locator('aside').getByText('Reportes').count(), 0);
await signOut();

await signIn('laura', 'propietaria-1');
await nav('Dashboard');
await page.screenshot({ path: 'dist-test/shots/dashboard.png', fullPage: true });
await nav('Auditoría');
await page.getByText('Juan Ríos registró un abono de $110.00').waitFor();
await page.screenshot({ path: 'dist-test/shots/auditoria.png' });
await nav('Pagos y abonos');
await btn('Anular', page.locator('main')).click();
await page.locator('main .badge.anulado').waitFor();
await nav('Administradores');
await page.screenshot({ path: 'dist-test/shots/usuarios.png' });
await nav('Administradores');
await page.getByText('Solo hay un superadministrador activo').waitFor();
await btn('Agregar administrador', page.locator('main')).click();
await field('Nombre').fill('Sofía Mora');
await field('Correo electrónico').fill('sofia@x.com');
await field('Usuario').fill('sofia');
await field('Rol').selectOption('superadmin');
await field('Contraseña temporal (mínimo 8)').fill('temporal-123');
await field('Su contraseña actual').fill('mala-clave');
await btn('Guardar').click();
await modal().getByText('Contraseña incorrecta.').waitFor();
await field('Su contraseña actual').fill('propietaria-1');
await btn('Guardar').click();
await gone();
await page.getByText('Solo hay un superadministrador activo').waitFor({ state: 'detached' });
const sofia = page.locator('main tr').filter({ hasText: 'sofia@x.com' });
await btn('Desactivar', sofia).click();
await field('Su contraseña actual').fill('propietaria-1');
await btn('Confirmar').click();
await gone();
await btn('Reactivar', sofia).click();
await field('Su contraseña actual').fill('propietaria-1');
await btn('Confirmar').click();
await gone();
assert.equal(await btn('Desactivar', page.locator('main tr').filter({ hasText: 'laura@x.com' })).count(), 0);
await btn('Transferir propiedad', page.locator('main')).click();
await field('Nuevo responsable').selectOption({ label: 'Juan Ríos · juan' });
await field('Mi cuenta quedará').selectOption('admin');
await field('Escriba TRANSFERIR').fill('TRANSFERIR');
await field('Su contraseña actual').fill('propietaria-1');
await page.screenshot({ path: 'dist-test/shots/transferir.png' });
await btn('Transferir el control').click();
await page.locator('aside').getByText('Auditoría').waitFor({ state: 'detached' });
await signOut();
await signIn('juan', 'definitiva-123');
await nav('Auditoría');
await page.getByText('Laura Dueña transfirió el control total a Juan Ríos').waitFor();

await nav('Configuración');
await field('Interés por mora (%)', page).fill('10');
await btn('Guardar').click();
await page.getByText('Configuración guardada.').waitFor();

await page.setViewportSize({ width: 390, height: 844 });
for (const route of ['dashboard', 'clientes', 'cobranza']) {
  await page.evaluate((r) => { location.hash = r; }, route);
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 0, `desborde horizontal en ${route}: ${overflow}px`);
  await page.screenshot({ path: `dist-test/shots/movil-${route}.png` });
}

assert.deepEqual(errors, []);
console.log('Recorrido completo: OK');
await browser.close();
await server.close();
