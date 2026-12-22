/* ============================================================
   CONFIGURAÇÃO DA NUVEM (Supabase)
   ============================================================
   Vazio: o site funciona sem login e guarda tudo neste navegador
   (bom para testar e para demonstração; só AGVs virtuais).

   Preenchido: login, empresas e dados no banco. Pegue os dois valores
   no painel do Supabase › Project Settings › API Keys / Data API:
     url   = Project URL             (https://xxxx.supabase.co)
     chave = Publishable key (sb_publishable_...) ou anon key
             (pode ficar no site: é pública; quem protege os dados
             são as regras do banco)
   NUNCA coloque aqui a secret / service_role key.

   O usuário e a senha do MQTT NÃO ficam aqui: cada empresa tem os
   seus, cadastrados pelo fornecedor em Usuários › MQTT, e o site
   recebe depois do login.

   Opcional, só para bancada SEM nuvem (url vazio): um broker de teste.
     mqttLocal: { url: "wss://...:8884/mqtt", usuario: "...", senha: "...", empresa: "demo" }
*/
window.CONFIG_NUVEM = {
    url: "https://bxdlgchbqfxwisasolyx.supabase.co/rest/v1/",
    chave: "sb_publishable_LW6lbl_ecxl-zzMuU72VBg_P1Y41sFN"
};
