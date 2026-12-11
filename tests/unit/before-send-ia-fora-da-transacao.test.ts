import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  runBeforeSend,
  type RunBeforeSendArgs,
} from '@/lib/agent-engine/guardrails/before-send';

/**
 * A PERGUNTA DESTE ARQUIVO (issue #405): a chamada ao MODELO da camada semântica de
 * promessa acontece com a transação do envio aberta?
 *
 * Não pode. Em 11/12/2026 uma sessão do worker ficou `idle in transaction` por 13 min
 * — a última consulta dela era `loadPromiseTable`, logo antes da chamada ao modelo —,
 * e o `alter table` da atualização seguinte esperou atrás dos locks dela. Uma DDL na
 * fila de lock bloqueia todo mundo que chega depois: a produção inteira respondeu
 * "Erro interno" por 14 min.
 *
 * O invariante é de POSIÇÃO, e por isso é medível sem Postgres: quando o classificador
 * roda, ainda não houve `begin` nem advisory lock. E o veredito dele continua chegando
 * à cadeia — mover a chamada não pode desligar o gate.
 *
 * POR QUE ELE NASCE VERMELHO: antes do conserto o classificador era chamado entre
 * `loadPromiseTable` e `loadDisclosureTemplate`, isto é, depois de `begin` e `lock`; a
 * primeira asserção via `['connect', 'begin', 'lock', …]` no momento da chamada.
 */

type Eventos = string[];

function poolFalso(eventos: Eventos) {
  const client = {
    query: vi.fn(async (sql: string): Promise<{ rows: unknown[] }> => {
      const s = String(sql).toLowerCase().trim();
      if (s.includes('pg_advisory_xact_lock')) eventos.push('lock');
      if (s === 'begin') eventos.push('begin');
      if (s === 'commit') eventos.push('commit');
      if (s === 'rollback') eventos.push('rollback');
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn(async () => {
      eventos.push('connect');
      return client;
    }),
    query: vi.fn().mockResolvedValue({ rows: [{ id: 'trace-1' }] }),
  };
  return { pool: pool as unknown as pg.Pool };
}

function argsDoTurno(pool: pg.Pool, extras: Partial<RunBeforeSendArgs> = {}): RunBeforeSendArgs {
  return {
    pool,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    tenantId: '00000000-0000-4000-8000-000000000001',
    leadId: '00000000-0000-4000-8000-000000000002',
    jobId: '00000000-0000-4000-8000-000000000003',
    channelSessionId: '00000000-0000-4000-8000-000000000004',
    body: 'Fica pronto até sexta, pode deixar.',
    optedOutThisTurn: false,
    crmDailyLimit: null,
    now: new Date('2026-12-11T12:00:00.000Z'),
    rng: () => 0,
    sleep: async () => {},
    gates: [],
    send: async () => ({ kind: 'sent', idempotencyKey: 'k', messageId: 'm' }),
    ...extras,
  };
}

describe('a camada semântica de promessa chama o modelo FORA da transação do envio (#405)', () => {
  it('quando o classificador roda, ainda não há `begin` nem lock', async () => {
    const eventos: Eventos = [];
    const { pool } = poolFalso(eventos);
    let eventosNaChamada: Eventos | null = null;

    const r = await runBeforeSend(
      argsDoTurno(pool, {
        classifyPromiseSemantic: async () => {
          eventosNaChamada = [...eventos];
          eventos.push('modelo');
          return { isPromise: false, suspectPhrase: null };
        },
        send: async () => {
          eventos.push('send');
          return { kind: 'sent', idempotencyKey: 'k', messageId: 'm1' };
        },
      }),
    );

    expect(r.status).toBe('sent');
    expect(eventosNaChamada, 'o classificador não foi chamado — instrumento morto').not.toBeNull();
    expect(eventosNaChamada).toEqual(['connect']);
    expect(eventos).toEqual(['connect', 'modelo', 'begin', 'lock', 'send', 'commit']);
  });

  it('o veredito continua chegando à cadeia: promessa detectada ainda veta', async () => {
    const eventos: Eventos = [];
    const { pool } = poolFalso(eventos);
    const send = vi.fn(async () => ({ kind: 'sent' as const, idempotencyKey: 'k', messageId: 'm2' }));

    // A cadeia de verdade só com o gate semântico: o que se mede é que o veredito,
    // obtido fora da transação, ainda é o que o gate lê dentro dela.
    const { BEFORE_SEND_GATES } = await import('@/lib/agent-engine/guardrails/before-send');
    const gateSemantico = BEFORE_SEND_GATES.filter((g) => g.name === 'semantic_promise');
    expect(gateSemantico, 'gate semântico não encontrado pelo nome').toHaveLength(1);

    const r = await runBeforeSend(
      argsDoTurno(pool, {
        gates: gateSemantico,
        classifyPromiseSemantic: async () => ({ isPromise: true, suspectPhrase: 'Fica pronto até sexta' }),
        send,
      }),
    );

    expect(r.status).toBe('vetoed');
    expect(send).not.toHaveBeenCalled();
    expect(eventos).toEqual(['connect', 'begin', 'lock', 'rollback']);
  });

  it('falha do classificador não deixa transação aberta: nada de `begin`', async () => {
    const eventos: Eventos = [];
    const { pool } = poolFalso(eventos);

    await expect(
      runBeforeSend(
        argsDoTurno(pool, {
          classifyPromiseSemantic: async () => {
            throw new Error('modelo fora do ar');
          },
        }),
      ),
    ).rejects.toThrow('modelo fora do ar');
    expect(eventos).not.toContain('begin');
    expect(eventos).not.toContain('lock');
  });
});
