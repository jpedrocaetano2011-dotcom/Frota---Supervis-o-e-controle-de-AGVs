#!/usr/bin/env python3
# Junta nucleo.mjs + manual.md + servidor.ts num index.ts só (para colar no
# painel do Supabase ou para o "supabase functions deploy mira").
#   python3 montar.py
import json, os, re
R = os.path.dirname(os.path.abspath(__file__))
nucleo = open(os.path.join(R, 'nucleo.mjs'), encoding='utf-8').read()
manual = open(os.path.join(R, 'manual.md'), encoding='utf-8').read()
servidor = open(os.path.join(R, 'servidor.ts'), encoding='utf-8').read()
imports = [l for l in servidor.splitlines() if l.startswith('import ')]
resto = '\n'.join(l for l in servidor.splitlines() if not l.startswith('import '))
saida = ('// GERADO por montar.py a partir de nucleo.mjs, manual.md e servidor.ts. Não edite aqui.\n'
         '// @ts-nocheck\n' + '\n'.join(imports) + '\n\n' + nucleo + '\n\nconst MANUAL = ' + json.dumps(manual, ensure_ascii=False) + ';\n' + resto + '\n')
open(os.path.join(R, 'index.ts'), 'w', encoding='utf-8').write(saida)
print('index.ts:', len(saida), 'caracteres')
