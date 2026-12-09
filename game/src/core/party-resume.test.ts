import { describe, expect, it } from 'vitest';
import type { Board, BoardNode } from './board';
import { pack } from './date';
import { Game } from './game';
import { claimable, partyResumeProblem, partySave, savedInfo } from './party-resume';
import { loadGame, saveGame, type SaveData } from './save';
import type { Answer, Ask, Step } from './types';

/** 讀取存檔 in 派對模式: a save becomes the room's game, the same on every phone. A hand-made ring board (no map files). */
function ring(): Board {
  const n = 16;
  const nodes = Array.from({ length: n }, (_, i): BoardNode => ({
    id: i + 1, x: 500 + Math.round(240 * Math.cos((i / n) * 2 * Math.PI)), y: 500 + Math.round(240 * Math.sin((i / n) * 2 * Math.PI)),
    adjacent: [((i + n - 1) % n) + 1, ((i + 1) % n) + 1, 0, 0], ref: 0, aux: 0, event: 0, oneWay: 0, noDrop: false,
  }));
  nodes[4].ref = 8001; nodes[11].ref = 8002;
  return { name: 'ring', mapId: 0, nodes, lands: [], facilities: [], companies: [], landscapes: [] };
}

/** A game played alone for some days (1P human on autopilot), saved at a turn menu as the game screen saves. */
function soloSave(): SaveData {
  const g = new Game({ mapId: 0, players: [0, 4, 9, 11].map((character, i) => ({ character, human: i === 0 })), fundIndex: 1, traffic: 0,
    landLimitIndex: 0, daysLimitIndex: 0, victoryIndex: 0, startDate: pack(2026, 12, 6), seed: 99 }, ring());
  const flow = g.run();
  for (let r = flow.next(); !r.done && g.daysElapsed < 400; r = flow.next(answer(r.value))) {
    if ('ask' in r.value && r.value.t === 'turn' && g.daysElapsed >= 10) return saveGame(g);
    if (g.daysElapsed >= 10) g.players[0].autopilot = false; // (back by hand: the next turn opens its menu, where a save is taken)
  }
  throw new Error('no turn menu after day 10');
}

/** Answers like a computer would let them: the turn by autopilot, nothing else. */
function answer(s: Step, seat?: (p: number) => Answer): Answer {
  if (!('ask' in s)) return undefined;
  const a = s as Ask & { p: number };
  if (a.t === 'seat') return seat?.(a.p) ?? 0;
  if (a.t === 'turn') return { action: 'autopilot' };
  if (a.t === 'auto-turn') return 0;
  return undefined;
}

/** Plays a loaded game for `days`, every human question answered by the same rule; the log of what happened. */
function play(data: SaveData, days: number, seat?: (p: number) => Answer): { g: Game; log: string[] } {
  const g = loadGame(JSON.parse(JSON.stringify(data)) as SaveData, ring()), log: string[] = [];
  const flow = g.run(), end = g.daysElapsed + days;
  for (let r = flow.next(); !r.done && g.daysElapsed < end; r = flow.next(answer(r.value, seat))) log.push(JSON.stringify(r.value));
  return { g, log };
}

describe('讀取存檔 in 派對模式', () => {
  const save = soloSave();

  it('a normal save can be played in a room; the kinds a room cannot play say why', () => {
    expect(partyResumeProblem(save)).toBe('');
    expect(partyResumeProblem({ ...save, settings: { ...save.settings, realtime: { length: 0 } } })).not.toBe('');
    expect(partyResumeProblem({ kind: 'tycoon' })).not.toBe('');
    expect(partyResumeProblem({ ...save, version: 999 })).not.toBe('');
  });

  it('the room sees the save\'s map, day and four players', () => {
    const info = savedInfo(save);
    expect(info.mapId).toBe(0);
    expect(info.days).toBeGreaterThanOrEqual(10);
    expect(info.seats.map(x => x.character)).toEqual([0, 4, 9, 11]);
    expect(claimable(info, 2)).toBe(true);
    expect(claimable(info, 4)).toBe(false);
  });

  it('the picked players are humans with the picker\'s name, the rest computers (1P too, when nobody picked it)', () => {
    const d = partySave(save, [undefined, '阿明', undefined, undefined], 1234);
    expect(d.settings.party).toBe(true);
    expect(d.settings.dropIn).toBe(true);
    expect(d.players.map(p => p.human)).toEqual([false, true, false, false]);
    expect(d.settings.players.map(p => p.human)).toEqual([false, true, false, false]);
    expect(d.players[1].nick).toBe('阿明');
    expect(d.players[0].whoPlays).toBe(2);
    expect(d.players[1].whoPlays).toBe(1);
    expect(save.players[0].human).toBe(true); // (the save itself is untouched)
    // the same as before otherwise: money, places, the day
    expect(d.players.map(p => [p.cash, p.bank, p.node])).toEqual(save.players.map(p => [p.cash, p.bank, p.node]));
    expect(d.game.daysElapsed).toBe(save.game.daysElapsed);
  });

  it('every phone loading the same room save plays the same game; another draw of the dice another one', () => {
    const d = partySave(save, ['阿明', undefined, undefined, undefined], 77);
    const a = play(d, 15), b = play(JSON.parse(JSON.stringify(d)) as SaveData, 15);
    expect(a.log.length).toBeGreaterThan(50);
    expect(b.log).toEqual(a.log);
    const c = play(partySave(save, ['阿明', undefined, undefined, undefined], 78), 15);
    expect(c.log).not.toEqual(a.log);
  });

  it('a computer not yet on the board (the first day) can be taken over too; a room with an older phone keeps the old way', () => {
    const first = (level?: string) => {
      const g = new Game({ mapId: 0, players: [0, 4, 9, 11].map((character, i) => ({ character, human: i === 0 })), fundIndex: 1, traffic: 0,
        landLimitIndex: 0, daysLimitIndex: 0, victoryIndex: 0, startDate: pack(2026, 12, 6), seed: 3, party: true, dropIn: true, ...(level ? { level } : {}) }, ring());
      const flow = g.run();
      let asked = false;
      for (let r = flow.next(); !r.done && g.daysElapsed < 1; r = flow.next(answer(r.value, p => { if (p === 1) { asked = true; return { nick: '小華' }; } return 0; })));
      return { g, asked };
    };
    const now = first();
    expect(now.asked).toBe(true);
    expect(now.g.players[1].human).toBe(true);
    expect(now.g.players[1].whoPlays).toBe(1);
    const old = first('1.3.0');
    expect(old.asked).toBe(false);
    expect(old.g.players[1].human).toBe(false);
  });

  it('a computer\'s seat is taken over by a player who joins (the \'seat\' question at its next turn)', () => {
    const d = partySave(save, ['阿明', undefined, undefined, undefined], 5);
    const { g, log } = play(d, 5, p => (p === 2 ? { nick: '小華' } : 0));
    expect(g.players[2].human).toBe(true);
    expect(g.players[2].nick).toBe('小華');
    expect(log.some(x => x.includes('seat-taken'))).toBe(true);
    expect(g.players[3].human).toBe(false);
  });
});
