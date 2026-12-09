/**
 * 派對模式 from a save (the user 2026-12-06): a room's host loads a saved game, everyone in the room picks one of its
 * players to go on with, and every phone starts from that same save. The players nobody picked are played by the
 * computer; whoever joins later takes one over (途中加入's 'seat' question at that player's next turn).
 *
 * Any normal save will do — one from 派對模式, or a game played alone — except the kinds a room cannot play.
 */
import { CHARACTERS } from './characters';
import { daySeed } from './rng';
import { isWorldSave, SAVE_VERSION, type SaveData } from './save';
import type { Player } from './types';

/** Out of the game for good (Game.isOut): bankrupt and not a beggar. (Not yet on the board, the first day, is in it.) */
const out = (p: Pick<Player, 'bankrupt' | 'whoPlays'>) => p.bankrupt && p.whoPlays === 0;

/** The first version that starts a room's game from a save: an older phone would start a new game instead. */
export const RESUME_SINCE = '1.4.3';

/** A saved player as the room shows it. */
export interface SavedSeat {
  character: number; name: string; /** Out of the game (bankrupt): nobody can play it. */ out: boolean; team?: number;
  /** 協同作戰 (Game.coop): a seat of the computers' side — the sides stay as they were, so no player can pick it. */ cpuSide?: true;
}
/** What the room shows of the save the host loaded (the whole save stays with the host until the game starts). */
export interface SavedInfo { mapId: number; date: number; days: number; seats: SavedSeat[] }

/** Why this save cannot be played in a room ('' it can). */
export function partyResumeProblem(s: unknown): string {
  if (!s || typeof s !== 'object') return '讀不出這個存檔';
  if (isWorldSave(s)) return '大富豪模式的存檔不能在派對模式讀取';
  const d = s as SaveData;
  if (d.version !== SAVE_VERSION || !d.settings || !Array.isArray(d.players)) return '存檔版本不符';
  if (d.settings.realtime) return '即時制的存檔不能在派對模式讀取';
  if (d.settings.trial) return '試玩的存檔不能在派對模式讀取';
  if (d.settings.challenge) return '挑戰模式的存檔不能在派對模式讀取';
  if (d.settings.myMap || d.settings.libMap) return '自建地圖的存檔不能在派對模式讀取';
  if (d.players.length > 8) return '這個存檔的玩家太多';
  if (d.players.every(out)) return '這局已經結束了';
  return '';
}

/** The room's view of a save: its map, date and players. */
export function savedInfo(s: SaveData): SavedInfo {
  return {
    mapId: s.settings.mapId, date: s.game.date, days: s.game.daysElapsed,
    seats: s.players.map((p, i) => ({
      character: p.character, name: p.nick || CHARACTERS[p.character]?.name || '玩家', out: out(p),
      ...(p.team ? { team: p.team } : {}),
      ...(s.settings.coop && !s.settings.players[i]?.human ? { cpuSide: true as const } : {}),
    })),
  };
}

/** Whether saved player `seat` can be picked (in range, still in the game). */
export function claimable(info: SavedInfo, seat: number): boolean {
  return Number.isInteger(seat) && seat >= 0 && seat < info.seats.length && !info.seats[seat].out && !info.seats[seat].cpuSide;
}

/**
 * The save as the room's game: `claims[seat]` the name of the player going on with that seat (none: the computer
 * plays it, and anyone joining may take it over). Every phone gets this same copy, so the game stays in step; `salt`
 * (the host's draw) gives the dice a new turn, as loading a save alone does (save.ts reshuffleGame).
 */
export function partySave(s: SaveData, claims: (string | undefined)[], salt: number, more: { level?: string } = {}): SaveData {
  const d = structuredClone(s);
  // 協同作戰 (Game.coop): the sides are the seats' `human` as the game began, so they stay; its humans' seats nobody
  // picked the computer plays for that side, and nobody takes a seat over later (no 途中加入 there, as in a new one)
  const coop = !!d.settings.coop;
  d.settings = { ...d.settings, party: true, ...(coop ? {} : { dropIn: true }), ...(more.level ? { level: more.level } : {}) };
  d.settings.players = d.settings.players.map((x, i) => {
    const { nick: _nick, ...rest } = x;
    void _nick;
    const name = claims[i];
    return { ...rest, human: coop ? x.human : !!name, ...(name ? { nick: name } : {}) };
  });
  d.players.forEach((p, i) => {
    const name = claims[i];
    p.autopilot = false;
    if (name) { p.human = true; p.nick = name; if (p.whoPlays === 2) p.whoPlays = 1; }
    else { p.human = false; delete p.nick; if (p.whoPlays === 1) p.whoPlays = 2; }
  });
  const rngSalt = (salt >>> 0) || 1;
  d.game = { ...d.game, rngSalt, rng: daySeed((((d.settings.seed ^ rngSalt) >>> 0) ^ 0x51ed5eed) >>> 0, d.game.daysElapsed) };
  return d;
}
