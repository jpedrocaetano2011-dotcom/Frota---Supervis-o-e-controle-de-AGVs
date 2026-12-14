# Eciton 0.34: Sair sempre à vista e a planta atualizada em todo aparelho

Só o site muda (nenhum firmware, nenhuma tabela nova).

## Sair

O **Sair** ficava no pé do menu da esquerda, depois de todos os itens. Com o menu comprido,
era preciso rolar o menu para achar. O administrador tem a tela Usuários e nem percebia;
operador, líder, manutenção e visualizador ficavam sem jeito de sair.

Agora o quadro da conta (nome, papel, empresa, **Sair**, e "Trocar empresa" para o
fornecedor) fica **grudado no pé do menu**, sempre à vista; o menu rola por trás dele. No
celular, abra o menu (☰): o Sair está no pé, por cima da faixa de atividade. O tablet do
Posto continua com o Sair no canto de cima.

## A planta se atualiza sozinha para todos

Antes, quando a planta mudava em outra tela, as outras só mostravam um aviso para
recarregar (e, com o mesmo usuário em dois aparelhos, nem isso). Agora cada tela **baixa a
planta nova e troca no lugar, sem recarregar**:

- **Publicação** (a planta que a operação usa): todos os usuários pegam a revisão nova, com
  o aviso "Planta atualizada: revisão N, publicada em outra tela". A Visão geral, o
  despacho e os Eciton I/O passam a usar a nova na hora.
- **Rascunho** (o que está sendo editado): quem edita a planta (administrador) e quem está
  com a tela Planta aberta pegam o rascunho novo; os outros só junto com a publicação.
- **Quando confere:** na hora, pelo tempo real do Supabase; ao voltar de tela apagada; e,
  de garantia, a cada **45 s** (uma consulta pequena: só a revisão e a hora da última
  mudança; a planta inteira só é baixada quando mudou).
- **Conflito:** se esta tela tem uma alteração no rascunho que ainda não subiu e a planta
  mudou em outro lugar, o rascunho daqui **não é trocado** (nem grava por cima do outro):
  fica o aviso para atualizar. A publicada vem mesmo assim.
- Missões já carregadas nos Atta continuam com a revisão anterior (como sempre).

## Testes

`testes/teste_nuvem_planta.js` (23, Supabase local): computador, celular e um operador;
rascunho e publicação chegando sozinhos (o operador pela conferência de 45 s, sem tempo
real), conflito sem perder nada, o Sair à vista para quem não tem a tela Usuários.
`testes/teste_nuvem.js` (67) continua passando.
