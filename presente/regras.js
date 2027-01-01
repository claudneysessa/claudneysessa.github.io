// Regras do sistema. O mesmo arquivo roda no servidor e no navegador (modo demonstração).
(function (raiz) {
  const MIN = 60000;
  const TOLERANCIA = 15 * MIN; // tempo para confirmar a saída depois do fim da aula

  const digitos = (v) => String(v || '').replace(/\D/g, '');

  function cpfValido(v) {
    const c = digitos(v);
    if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
    const dv = (n) => {
      let s = 0;
      for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
      return ((s * 10) % 11) % 10;
    };
    return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
  }

  const mascarar = (cpf) => '***.' + cpf.slice(3, 6) + '.' + cpf.slice(6, 9) + '-**';

  function distancia(a, b) {
    const r = Math.PI / 180;
    const x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
      Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
    return Math.round(12742000 * Math.asin(Math.sqrt(x)));
  }

  const posOk = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

  const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
  const aleatorio = (n) => {
    const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
    const b = new Uint8Array(n);
    globalThis.crypto.getRandomValues(b);
    return Array.from(b, (x) => letras[x % letras.length]).join('');
  };

  const fimReal = (a) => Math.min(a.fim, a.fechadaEm || Infinity);
  const aberta = (a, t) => t < fimReal(a);

  // Tempo que vale: da entrada até a saída confirmada, sem passar do fim da aula.
  function resumo(a, aluno) {
    const min = aluno.saida
      ? Math.max(0, Math.floor((Math.min(aluno.saida, fimReal(a)) - Math.max(aluno.entrada, a.inicio)) / MIN)) : 0;
    const exigido = Math.ceil(((a.fim - a.inicio) / MIN) * a.minimo / 100);
    return { minutos: min, exigido, conta: !!aluno.saida && min >= exigido };
  }

  // Dados da aula que o aluno pode ver (sem lista de presença e sem a senha).
  const publica = (a, t, pos) => ({
    id: a.id, tema: a.tema, curso: a.curso, aprovacao: a.aprovacao, local: a.local, inicio: a.inicio, fim: a.fim, raio: a.raio, minimo: a.minimo, lat: a.lat, lng: a.lng,
    aberta: aberta(a, t), fimReal: fimReal(a), dist: posOk(pos) ? distancia(pos, a) : null,
  });
  // pendente: aguardando o admin; recusado: admin negou; liberado: está na aula
  const situacao = (al) => (al.recusado ? 'recusado' : al.entrada ? 'liberado' : 'pendente');
  const meu = (a, al) => ({ token: al.token, nome: al.nome, situacao: situacao(al), entrada: al.entrada || null, saida: al.saida || null, ...resumo(a, al) });
  // aulas gravadas antes destas opções continuam abrindo
  const completar = (a) => a && { tema: a.curso, aprovacao: 'todos', liberados: [], ...a };

  const numero = (v, min, max, nome) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw erro(`${nome}: use um valor de ${min} a ${max}.`);
    return n;
  };
  const texto = (v, nome, max = 80) => {
    const s = String(v || '').trim().slice(0, max);
    if (!s) throw erro(`Preencha: ${nome}.`);
    return s;
  };

  // aprovacao 'todos': quem está na área entra. 'liberar': o admin aprova cada CPF,
  // menos os que ele já colocou na aula (liberados).
  // store: { listar(), ler(id), gravar(aula) }   Uma aula = um JSON.
  function criarApi(store, agora) {
    const listar = () => store.listar().map(completar);
    const ler = (id) => {
      const a = completar(/^[a-z0-9]{4,20}$/.test(id || '') && store.ler(id));
      if (!a) throw erro('Aula não encontrada.', 404);
      return a;
    };
    const naArea = (a, pos) => {
      if (!posOk(pos)) throw erro('Libere a localização para confirmar que você está na aula.');
      const d = distancia(pos, a);
      if (d > a.raio) throw erro(`Você está a ${d} m do local. É preciso estar a até ${a.raio} m.`, 403);
      return d;
    };
    const detalhe = (a) => ({
      ...a, aberta: aberta(a, agora()), fimReal: fimReal(a),
      alunos: a.alunos.map((x) => ({ ref: x.token.slice(0, 8), nome: x.nome, cpf: mascarar(x.cpf), situacao: situacao(x), pedido: x.pedido || null, entrada: x.entrada || null, saida: x.saida || null, ...resumo(a, x) })),
      liberados: a.liberados.map((x) => ({ nome: x.nome, cpf: mascarar(x.cpf), entrou: a.alunos.some((y) => y.cpf === x.cpf) })),
    });
    const noPrazo = (a) => { if (agora() > fimReal(a) + TOLERANCIA) throw erro('Esta aula já foi encerrada.'); };
    // O tempo conta desde o pedido, para o aluno não perder minutos esperando a aprovação.
    const liberar = (al) => { al.entrada = al.entrada || al.pedido; delete al.recusado; };

    return {
      perto: ({ pos }) => {
        if (!posOk(pos)) return [];
        return listar().filter((a) => aberta(a, agora())).map((a) => publica(a, agora(), pos))
          .filter((a) => a.dist <= 5000).sort((x, y) => x.dist - y.dist);
      },
      aula: ({ id, pos }) => publica(ler(id), agora(), pos),
      codigo: ({ codigo, pos }) => {
        const c = String(codigo || '').trim().toUpperCase();
        const a = listar().find((x) => x.codigo === c && aberta(x, agora()));
        if (!a) throw erro('Nenhuma aula aberta com essa senha.', 404);
        return publica(a, agora(), pos);
      },
      entrar: ({ id, cpf, nome, pos }) => {
        const a = ler(id), t = agora(), c = digitos(cpf);
        if (!aberta(a, t)) throw erro('Esta aula já foi encerrada.');
        if (!cpfValido(c)) throw erro('Confira o CPF: os números não batem.');
        const d = naArea(a, pos);
        let al = a.alunos.find((x) => x.cpf === c);
        if (!al) {
          const inscrito = a.liberados.find((x) => x.cpf === c);
          al = { token: aleatorio(16), cpf: c, nome: inscrito ? inscrito.nome : texto(nome, 'seu nome'), pedido: t, distEntrada: d };
          if (inscrito || a.aprovacao === 'todos') liberar(al);
          a.alunos.push(al);
          store.gravar(a);
        }
        return meu(a, al);
      },
      registro: ({ id, token }) => {
        const a = ler(id), al = a.alunos.find((x) => x.token === token);
        if (!al) throw erro('Registro não encontrado.', 404);
        return meu(a, al);
      },
      sair: ({ id, token, pos }) => {
        const a = ler(id), t = agora(), al = a.alunos.find((x) => x.token === token);
        if (!al) throw erro('Registro não encontrado.', 404);
        if (situacao(al) !== 'liberado') throw erro('Sua entrada ainda não foi liberada.', 403);
        if (al.saida) return meu(a, al);
        if (t > fimReal(a) + TOLERANCIA) throw erro('O prazo para confirmar a saída já passou.');
        al.distSaida = naArea(a, pos);
        al.saida = t;
        store.gravar(a);
        return meu(a, al);
      },
      // rotas do admin
      'admin/aulas': () => listar().map(detalhe).sort((x, y) => Number(y.aberta) - Number(x.aberta) || y.inicio - x.inicio),
      'admin/abrir': (d) => {
        const t = agora();
        if (!posOk(d.pos)) throw erro('Libere a localização: ela vira o local da aula.');
        const codigo = (String(d.codigo || '').trim() || aleatorio(5)).toUpperCase().slice(0, 12);
        if (listar().some((x) => x.codigo === codigo && aberta(x, t))) throw erro('Já existe aula aberta com essa senha.');
        const a = {
          id: aleatorio(8), tema: texto(d.tema, 'tema da aula'), curso: String(d.curso || '').trim().slice(0, 80), local: texto(d.local, 'local'), codigo,
          inicio: t, fim: t + numero(d.horas, 0.5, 12, 'Duração') * 60 * MIN,
          raio: numero(d.raio, 20, 2000, 'Raio'), minimo: numero(d.minimo, 1, 100, 'Presença mínima'),
          lat: d.pos.lat, lng: d.pos.lng, aprovacao: d.aprovacao === 'liberar' ? 'liberar' : 'todos', liberados: [], alunos: [],
        };
        store.gravar(a);
        return detalhe(a);
      },
      'admin/incluir': ({ id, cpf, nome }) => {
        const a = ler(id), c = digitos(cpf);
        noPrazo(a);
        if (!cpfValido(c)) throw erro('Confira o CPF: os números não batem.');
        if (a.liberados.some((x) => x.cpf === c)) throw erro('Este CPF já está na aula.');
        const n = texto(nome, 'nome do aluno'), al = a.alunos.find((x) => x.cpf === c);
        a.liberados.push({ cpf: c, nome: n });
        if (al) liberar(al);
        store.gravar(a);
        return detalhe(a);
      },
      'admin/decidir': ({ id, ref, aprovar }) => {
        const a = ler(id);
        noPrazo(a);
        const alvo = ref === 'todos' ? a.alunos.filter((x) => situacao(x) === 'pendente') : a.alunos.filter((x) => !x.entrada && x.token.slice(0, 8) === ref);
        alvo.forEach((al) => { if (aprovar) liberar(al); else al.recusado = true; });
        store.gravar(a);
        return detalhe(a);
      },
      'admin/fechar': ({ id }) => {
        const a = ler(id);
        if (aberta(a, agora())) { a.fechadaEm = agora(); store.gravar(a); }
        return detalhe(a);
      },
    };
  }

  const R = { criarApi, cpfValido, distancia, resumo, digitos, TOLERANCIA };
  if (typeof module !== 'undefined' && module.exports) module.exports = R; else raiz.Regras = R;
})(typeof self !== 'undefined' ? self : globalThis);
