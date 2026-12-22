// Gera o par de chaves da licença (uma vez, na E4M):
//   node gerar-chaves.mjs
// - LICENCA_CHAVE_PRIVADA: vai SÓ nos segredos do Supabase da E4M
//   (Edge Functions › Secrets). Nunca no site, nunca no cliente, nunca no Git.
// - LICENCA_CHAVE_PUBLICA: vai no site (site/licenca-chave.js) e no .env do
//   agente de licença. Pública: só confere, não assina.
import { generateKeyPairSync } from "node:crypto";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
const priv = privateKey.export({ format: "der", type: "pkcs8" });
console.log("LICENCA_CHAVE_PRIVADA=" + priv.toString("base64"));
console.log("LICENCA_CHAVE_PUBLICA=" + pub.toString("base64"));
