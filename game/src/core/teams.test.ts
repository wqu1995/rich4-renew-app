import { describe, expect, it } from 'vitest';
import type { Board, BoardNode, Land } from './board';
import { pack } from './date';
import type { Flow } from './flow';
import { Game } from './game';
import type { Answer, Ask, GameEvent, GameSettings, Player } from './types';

/**
 * 組隊 (team mode): teammates are allies for the whole game (the 同盟卡's rules, no days counting down) and win together.
 * A hand-made ring board, so the tests need none of the map files.
 */
function ring(): Board {
  const n = 12;
  const nodes = Array.from({ length: n }, (_, i): BoardNode => ({
    id: i + 1, x: 500 + Math.round(200 * Math.cos((i / n) * 2 * Math.PI)), y: 500 + Math.round(200 * Math.sin((i / n) * 2 * Math.PI)),
    adjacent: [((i + n - 1) % n) + 1, ((i + 1) % n) + 1, 0, 0], ref: 0, aux: 0, event: 0, oneWay: 0, noDrop: false,
  }));
  nodes[3].ref = 8001; nodes[9].ref = 8002; // a hospital and a prison
  return { name: 'ring', mapId: 0, nodes, lands: [], facilities: [], companies: [], landscapes: [] };
}

function makeGame(teams: (number | undefined)[], humans = [true, false, false, false, false, false, false, false], victoryIndex = 0): Game {
  const settings: GameSettings = {
    mapId: 0, players: [0, 4, 9, 11, 1, 2, 3, 5].slice(0, teams.length).map((character, i) => ({ character, human: humans[i], ...(teams[i] ? { team: teams[i] } : {}) })),
    fundIndex: 1, traffic: 0, landLimitIndex: 0, daysLimitIndex: 0, victoryIndex, startDate: pack(2026, 12, 6), seed: 7,
  };
  const g = new Game(settings, ring());
  for (const p of g.players) { p.placed = true; p.whoPlays = p.human ? 1 : 2; p.node = 1; p.lastNode = 12; }
  return g;
}

function drive(flow: Flow<unknown>): GameEvent[] { return run(flow).events; }
function run<T>(flow: Flow<T>): { value: T; events: GameEvent[] } {
  const events: GameEvent[] = [];
  let r = flow.next();
  for (; !r.done; r = flow.next()) if (!('ask' in r.value)) events.push(r.value);
  return { value: r.value, events };
}

describe('組隊', () => {
  it('teammates start allied for good; a game without teams has no alliances', () => {
    const g = makeGame([1, 2, 1, 2]);
    expect(g.players.map(p => p.ally)).toEqual([3, 4, 1, 2]);
    expect(g.players.every(p => p.allyDays === 0)).toBe(true);
    expect(makeGame([undefined, undefined, undefined, undefined]).players.every(p => p.ally === 0)).toBe(true);
  });

  it('a 2 against 1 game: the lone player has no ally', () => {
    const g = makeGame([1, 1, 2]);
    expect(g.players.map(p => p.ally)).toEqual([2, 1, 0]);
    expect(g.teamLocked(g.players[0])).toBe(true);
    expect(g.teamLocked(g.players[2])).toBe(false);
  });

  it('no grudge against a teammate, and the alliance holds; against a rival as before', () => {
    const g = makeGame([1, 1, 2, 2]);
    g.addHostility(0, 1, 500);
    expect(g.players[0].hostility[1]).toBe(0);
    expect(g.players[0].ally).toBe(2);
    g.addHostility(0, 2, 500);
    expect(g.players[0].hostility[2]).toBe(500);
    g.endAlly(g.players[0]);
    expect(g.players[0].ally).toBe(2);
    expect(g.players[1].ally).toBe(1);
  });

  it('a teammate pays no toll to the other', () => {
    const g = makeGame([1, 1, 2, 2]);
    g.current = 1;
    expect(run(g.collect(g.players[1], g.players[0], 5000, '過路費', false)).value).toBeNull();
    g.current = 2;
    expect(run(g.collect(g.players[2], g.players[0], 5000, '過路費', false)).value).toEqual({ payer: 2, amount: 5000 });
  });

  it('the human broke, their computer teammate plays on; one team left wins, the human with it', () => {
    const g = makeGame([1, 1, 2, 2]);
    drive(g.bankrupt(g.players[0]));
    expect(g.over).toBeNull();
    expect(g.players[1].ally).toBe(0); // (bankruptcy ends the alliance, as with the card)
    drive(g.bankrupt(g.players[2]));
    expect(g.over).toBeNull();
    const end = drive(g.bankrupt(g.players[3]));
    expect(g.over).toEqual({ winner: 1, code: 2 });
    expect(end.some(e => e.t === 'say' && e.text.includes('隊伍獲勝'))).toBe(true);
  });

  it('the money target counts the team\'s assets together', () => {
    const g = makeGame([1, 1, 2, 2], [true, false, false, false], 1);
    for (const p of g.players) { p.cash = 0; p.bank = 0; }
    g.players[0].cash = g.victoryTarget * 0.6;
    g.players[1].cash = g.victoryTarget * 0.5;
    g.players[2].cash = g.victoryTarget * 0.9;
    drive((g as unknown as { checkVictory(): Flow }).checkVictory());
    expect(g.over?.winner).toBe(0);
    expect(g.over?.code).toBe(2);
  });

  it('8 players in four teams of two: each paired with their teammate, the NPCs after them', () => {
    const g = makeGame([1, 2, 3, 4, 1, 2, 3, 4]);
    expect(g.npcBase).toBe(8);
    expect(g.players.map(p => p.ally)).toEqual([5, 6, 7, 8, 1, 2, 3, 4]);
    expect(g.players.every(p => p.hostility.length === 8)).toBe(true);
  });

  it('6 players, three teams: play goes on until one team is left, its human winning with it', () => {
    const g = makeGame([1, 1, 2, 2, 3, 3]);
    for (const id of [2, 3, 4]) { drive(g.bankrupt(g.players[id])); expect(g.over).toBeNull(); }
    drive(g.bankrupt(g.players[5]));
    expect(g.over?.code).toBe(2);
    expect([0, 1]).toContain(g.over?.winner);
  });

  for (const teams of [[1, 1, 2, 2, 3, 3], [1, 2, 3, 4, 1, 2, 3, 4]]) it(`a ${teams.length}-player team game plays a long computer game through`, () => {
    const g = makeGame(teams, teams.map(() => false));
    const turns = new Array(teams.length).fill(0);
    const flow = g.run();
    for (let r = flow.next(); !r.done && g.daysElapsed < 60; r = flow.next()) {
      const s = r.value as { t?: string; p?: number; ask?: boolean };
      if (s.t === 'turn' && !s.ask && s.p !== undefined) turns[s.p]++;
    }
    expect(g.daysElapsed >= 60 || !!g.over).toBe(true);
    for (const [i, n] of turns.entries()) if (!g.players[i].bankrupt) expect(n).toBeGreaterThan(10);
  });

  it('1.4 co-op rules: 組隊 teammates are teammates for everything that spares one, the computers never aim at them', () => {
    const g = makeGame([1, 2, 1, 2]);
    expect(g.teamMode).toBe(true);
    expect(g.coop).toBe(false);
    expect(g.teammates(0, 2)).toBe(true);
    expect(g.teammates(g.players[1], g.players[3])).toBe(true);
    expect(g.teammates(0, 1)).toBe(false);
    expect(g.smart.rival(g.players[1], g.players[3])).toBe(false);
    expect(g.smart.rival(g.players[1], g.players[0])).toBe(true);
    const solo = makeGame([undefined, undefined, undefined, undefined]);
    expect(solo.teamMode).toBe(false);
    expect(solo.teammates(0, 2)).toBe(false);
  });

  it('a teammate rescues a player who cannot pay (資金贈予), as in 協同作戰', () => {
    const g = makeGame([1, 2, 1, 2], [false, false, false, false]);
    g.players[0].cash = 0; g.players[0].bank = 0;
    g.players[2].cash = 500000;
    const { value } = run(g.rescue(g.players[0], 20000));
    expect(value).toBeGreaterThanOrEqual(20000);
    expect(g.players[0].cash).toBeGreaterThanOrEqual(20000);
    const lone = makeGame([undefined, undefined, undefined, undefined], [false, false, false, false]);
    expect(run(lone.rescue(lone.players[0], 20000)).value).toBe(0);
  });

  /** A lot of player `owner` (index) on the ring, level `level`. */
  const lot = (g: Game, owner: number, level = 1): Land => {
    const land: Land = { id: g.board.lands.length + 1, x: 0, y: 0, name: '測試街', tmpState: 0, chain: false, owner: owner + 1, level, facing: 0,
      price: 1000, perLevel: 500, tolls: [100, 200, 300, 400, 500, 600], lastToll: 0, expire: 0 };
    g.board.lands.push(land);
    return land;
  };
  const upgrade = (g: Game, p: number, land: Land, answer: (a: Ask) => Answer = () => undefined) => {
    g.current = p;
    const flow = (g as unknown as { upgradeForTeammate(p: Player, l: Land): Flow }).upgradeForTeammate(g.players[p], land);
    const asks: Ask[] = [], events: GameEvent[] = [];
    for (let r = flow.next(); !r.done; ) {
      if ('ask' in r.value) { asks.push(r.value); r = flow.next(answer(r.value)); } else { events.push(r.value); r = flow.next(); }
    }
    return { asks, events };
  };

  it('on a teammate\'s lot the lander may pay to raise it a level; the lot stays the teammate\'s', () => {
    const g = makeGame([1, 2, 1, 2]);
    const land = lot(g, 2), cash = g.players[0].cash, ownerCash = g.players[2].cash;
    const { asks, events } = upgrade(g, 0, land, () => true);
    expect(asks.map(a => a.t === 'yesno' && a.kind)).toEqual(['upgrade-teammate-land']);
    expect(land.level).toBe(2);
    expect(land.owner).toBe(3);
    expect(g.players[0].cash).toBe(cash - 500 * g.priceIndex);
    expect(g.players[2].cash).toBe(ownerCash);
    expect(events.some(e => e.t === 'build' && e.p === 0)).toBe(true);
    // no: nothing changes
    const again = upgrade(g, 0, land, () => false);
    expect(again.asks.length).toBe(1);
    expect(land.level).toBe(2);
  });

  it('no offer on a rival\'s lot, a full lot, without the cash, or in a room with a phone before 1.4.4', () => {
    const g = makeGame([1, 2, 1, 2]);
    expect(upgrade(g, 0, lot(g, 1)).asks.length).toBe(0);
    expect(upgrade(g, 0, lot(g, 2, 5)).asks.length).toBe(0);
    g.players[0].cash = 10;
    expect(upgrade(g, 0, lot(g, 2)).asks.length).toBe(0);
    const old = makeGame([1, 2, 1, 2]);
    (old.settings as { level?: string }).level = '1.4.3';
    expect(upgrade(old, 0, lot(old, 2)).asks.length).toBe(0);
  });

  it('a computer upgrades its teammate\'s lot when it keeps its reserve', () => {
    const g = makeGame([1, 2, 1, 2], [false, false, false, false]);
    const land = lot(g, 2);
    g.players[0].cash = 100000;
    upgrade(g, 0, land);
    expect(land.level).toBe(2);
    const poor = lot(g, 2);
    g.players[0].cash = 600; g.players[0].bank = 0;
    upgrade(g, 0, poor);
    expect(poor.level).toBe(1);
  });

  it('a teammate\'s 「免收」 line now and then only (about one in four), the same on every phone; a sealed lot still says why', () => {
    const g = makeGame([1, 2, 1, 2]);
    const said: boolean[] = [];
    for (let d = 0; d < 80; d++) {
      g.daysElapsed = d; g.current = 0;
      said.push(run(g.ownerCollects(g.players[2], 0, '過路費')).events.some(e => e.t === 'say'));
    }
    const n = said.filter(Boolean).length;
    expect(n).toBeGreaterThan(8);
    expect(n).toBeLessThan(35);
    // the same game twice: the same days
    const h = makeGame([1, 2, 1, 2]);
    expect(said.map((_, d) => { h.daysElapsed = d; return h.teamLine(2, 0); })).toEqual(said);
    // still free every time, said or not
    g.daysElapsed = 3; g.current = 0;
    expect(run(g.ownerCollects(g.players[2], 0, '過路費')).value).toBe(false);
    // a rival's sealed lot, and a sealed lot of the teammate: said every time
    g.daysElapsed = 4;
    expect(run(g.ownerCollects(g.players[2], 0x31, '過路費')).events.some(e => e.t === 'say')).toBe(true);
    // a game without teams: the alliance card's line every time
    const solo = makeGame([undefined, undefined, undefined, undefined]);
    solo.players[0].ally = 3; solo.players[2].ally = 1; solo.current = 0;
    for (let d = 0; d < 8; d++) { solo.daysElapsed = d; expect(run(solo.ownerCollects(solo.players[2], 0, '過路費')).events.some(e => e.t === 'say')).toBe(true); }
  });

  it('a team game plays a long computer game through', () => {
    const g = makeGame([1, 2, 1, 2], [false, false, false, false]);
    const flow = g.run();
    for (let r = flow.next(); !r.done && g.daysElapsed < 60; r = flow.next());
    expect(g.daysElapsed >= 60 || !!g.over).toBe(true);
  });
});
