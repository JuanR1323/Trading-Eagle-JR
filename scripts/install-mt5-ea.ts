import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJRDataBridgeMql5 } from '../server/jrDataBridgeTemplate';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env');
let env = fs.readFileSync(envPath, 'utf8');
const tokenMatch = env.match(/^MT5_BRIDGE_TOKEN=([a-f0-9]{64})$/m);
const token = tokenMatch?.[1] || crypto.randomBytes(32).toString('hex');
env = env.match(/^MT5_BRIDGE_TOKEN=.*$/m)
  ? env.replace(/^MT5_BRIDGE_TOKEN=.*$/m, `MT5_BRIDGE_TOKEN=${token}`)
  : `${env.trimEnd()}\nMT5_BRIDGE_TOKEN=${token}\n`;
fs.writeFileSync(envPath, env, 'utf8');

const source = buildJRDataBridgeMql5({
  ingestUrl: 'http://localhost:3000/api/mt5/ingest',
  heartbeatUrl: 'http://localhost:3000/api/mt5/heartbeat',
  token,
  symbolsCsv: env.match(/^MT5_SYMBOLS=(.+)$/m)?.[1].trim() || 'EURUSD',
});
const generatedPath = path.join(root, 'JR_DataBridge.mq5');
fs.writeFileSync(generatedPath, source, 'utf8');
console.log(`EA generado: ${generatedPath}`);

const terminalRoot = path.join(process.env.APPDATA || '', 'MetaQuotes', 'Terminal');
let copied = 0;
if (fs.existsSync(terminalRoot)) {
  for (const entry of fs.readdirSync(terminalRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const experts = path.join(terminalRoot, entry.name, 'MQL5', 'Experts');
    if (!fs.existsSync(experts)) continue;
    const destination = path.join(experts, 'JR_DataBridge.mq5');
    fs.copyFileSync(generatedPath, destination);
    console.log(`Copiado a: ${destination}`);
    copied++;
  }
}
if (copied === 0) {
  console.log('No se detectó MQL5\\Experts. Abre MT5 > Archivo > Abrir carpeta de datos y vuelve a ejecutar este script.');
}
console.log('Token Bearer de 64 caracteres generado y guardado en .env.');
