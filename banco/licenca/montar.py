#!/usr/bin/env python3
# Junta nucleo.mjs + servidor.ts num index.ts só (para colar no painel do
# Supabase ou para o "supabase functions deploy licenca").
#   python3 montar.py
import os, re
R = os.path.dirname(os.path.abspath(__file__))
nucleo = open(os.path.join(R, 'nucleo.mjs'), encoding='utf-8').read()
servidor = open(os.path.join(R, 'servidor.ts'), encoding='utf-8').read()
imports = [l for l in servidor.splitlines() if l.startswith('import ')]
resto = '\n'.join(l for l in servidor.splitlines() if not l.startswith('import '))
saida = ('// GERADO por montar.py a partir de nucleo.mjs e servidor.ts. Não edite aqui.\n'
         '// @ts-nocheck\n' + '\n'.join(imports) + '\n\n' + nucleo + '\n' + resto + '\n')
open(os.path.join(R, 'index.ts'), 'w', encoding='utf-8').write(saida)
print('index.ts:', len(saida), 'caracteres')
