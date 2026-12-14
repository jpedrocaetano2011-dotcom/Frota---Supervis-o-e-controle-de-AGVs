# Eciton 0.33: demarcação de piso e a mesma planta em todo aparelho

Só o site muda (nenhum firmware, nenhuma tabela nova).

## Demarcação de piso (limite de posto de trabalho)

No CAD, o limite de posto de trabalho (a faixa pintada no chão, 5 a 10 cm) costuma ser
desenhado como **linha dupla fina**, às vezes na mesma camada das paredes. Até a 0.32, o
"Achar paredes e portas" via duas linhas paralelas e fazia uma parede: o posto ficava
fechado por "paredes" e as fitas não podiam entrar nele.

Agora existe o tipo **Demarcação de piso** (biblioteca › Circulação): faixa amarela no chão,
no 2D e no 3D. **Não é obstáculo**: as linhas passam por cima, o AGV virtual não a enxerga,
nenhum erro de "atravessa parede".

- **Achar paredes e portas**: linha dupla **até 12 cm** vira demarcação (amarela na prévia);
  mais grossa, parede (branca). O campo "Linha dupla até [12] cm é demarcação de piso" muda
  o limite (0 = tudo é parede, como antes). O valor fica lembrado.
- **Divisória**: linha dupla fina **com porta** (o arco de abertura) é parede fina de
  escritório, não faixa: aquele contorno inteiro continua parede.
- **Planta que já tem as paredes geradas** (0.30 a 0.32): o bloco da Cobertura 3D mostra
  "N paredes finas (até 12 cm)" com **Virar demarcação de piso** (um clique para todas).
- **Uma por uma**: clique na parede › "É demarcação de piso" ou **"A volta toda (N peças)"**
  (o contorno inteiro: as peças encostadas pela ponta). Na demarcação: "É parede
  (obstáculo)" e "A volta toda é parede".
- Na Cobertura 3D, a demarcação conta como feita (o traço não fica laranja).

No DXF do cliente: 1.258 m de parede + 129 m de divisória (com as 11 portas) ficam parede;
735 m de faixa de posto viram demarcação.

## A mesma planta no computador e no celular

A planta da empresa fica no banco (Supabase); cada tela baixa a planta quando abre. Por que
duas telas podiam mostrar plantas diferentes:

1. **Rascunho × publicada.** O editor (Planta) mostra o **rascunho** (o que você está
   editando); a Visão geral, o despacho e os Atta usam a **publicada** (a "em uso: rev N").
   Mexeu e não publicou: o editor mostra uma coisa e o resto do sistema outra. O selo do
   editor diz "Alterações não publicadas · em uso: rev N".
2. **Aba velha.** O celular guarda a aba aberta por dias; ela continua com a planta de quando
   abriu. O aviso de "mudou em outra tela" só vinha quando **outra pessoa** mudava; com o
   mesmo usuário nos dois aparelhos, nada avisava. E só para publicação, não para o rascunho.
3. **Andar e vista.** Com andares, cada tela mostra o andar escolhido nela (as abas de
   andar); e cada aparelho lembra se o mapa estava em 2D ou 3D.
4. **Sem entrar.** Sem login, o site abre a planta de exemplo (só no navegador).

O que mudou:

- Avisa também quando é **o mesmo usuário em outro aparelho ou aba**, e também quando muda
  o **rascunho** (não só a publicação): "Mudança em outra tela (outro aparelho, outra aba ou
  outra pessoa): o rascunho da planta. Atualize…".
- Quando a aba volta de dormir (celular com a tela apagada, 20 s ou mais), ela confere o
  banco e avisa se a planta mudou.
- **Não passa por cima.** Antes, o último a gravar ganhava: o celular desatualizado podia
  apagar o rascunho do computador. Agora, antes de gravar o rascunho, a tela confere se
  alguém gravou depois que ela abriu; se sim, **não grava** e pede para atualizar.

## Testes

- `testes/teste_demarcacao.js` (14): tipo, linha fina × parede, entrada do posto aberta,
  limite 0 e 25 cm, cobertura, fita atravessando a faixa (ok) e a parede (erro),
  divisória com porta, "a volta toda".
- `testes/teste_site_033.js` (15): prévia amarela, limite, converter as paredes finas, uma
  por uma e a volta toda, gerar de novo sem duplicar, 3D.
- `testes/teste_nuvem_planta.js` (14, Supabase local): computador e celular com o mesmo
  usuário; aviso ao voltar, celular desatualizado não apaga o computador, publicação, os
  dois iguais depois de atualizar.
- `testes/dxf-estilos.js` ganhou o estilo `postos` (faixas de 10 cm na camada das paredes).
