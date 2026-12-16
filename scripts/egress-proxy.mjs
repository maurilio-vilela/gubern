// GUB-008 — daemon do proxy CONNECT de egress do perfil de dono (docs/51 §14, docs/52 §5).
// Uso: node scripts/egress-proxy.mjs <manifesto.yaml> <profile-id> <workspace-id> <porta>
// Escuta só em 127.0.0.1. Política derivada de `egress_hosts` do perfil (host exato, porta 443).
// Saída: uma linha JSON de auditoria por túnel, só metadados (sem conteúdo, sem credenciais).
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { parse } from 'yaml';
import { parseOwnerRuntimeProfiles, ownerProfileConnectPolicy } from '../dist/src/owner-runtime-profile.js';
import { createEgressProxy } from '../dist/src/egress-proxy.js';

const [manifestPath, profileId, workspaceId, portText] = process.argv.slice(2);
const port = Number(portText);
if (!manifestPath || !profileId || !workspaceId || !Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('uso: egress-proxy.mjs <manifesto.yaml> <profile-id> <workspace-id> <porta 1024-65535>');
  process.exit(2);
}
const profile = parseOwnerRuntimeProfiles(parse(await readFile(manifestPath, 'utf8'))).find((p) => p.id === profileId);
if (!profile) {
  console.error('Perfil não encontrado no manifesto.');
  process.exit(2);
}
const policy = ownerProfileConnectPolicy(profile, workspaceId, 'owner-egress', 1);
const proxy = createEgressProxy({
  policy,
  session_id: `proxy-${randomUUID().slice(0, 8)}`,
  max_connections: 64,
  on_audit: (event) => process.stdout.write(JSON.stringify(event) + '\n'),
});
proxy.server.listen(port, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ event: 'listening', port, profile_id: profile.id, hosts: policy.hosts.map((h) => h.host) }) + '\n');
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => proxy.server.close(() => process.exit(0)));
}
