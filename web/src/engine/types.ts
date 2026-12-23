export type Day = 'weekday' | 'saturday' | 'holiday';
export type Dir = 'up' | 'down';

/** [정류소 ID, 이름, 위도, 경도, 보행 노드, 스냅 거리] */
export type RawStop = [string, string, number, number, number, number];
export interface RawGroup { r: string; d: string; day: string; s: [number, number, number, number, number][]; p: [number, number][][] }
export interface RawAccess { l: number; s: string; d: Dir; e: string | null; v: 'confirmed' | 'single_source' | 'unverified'; n: number; w: string[]; o: string[] }
export interface TransitData {
  stops: RawStop[];
  groups: RawGroup[];
  /** [id, 호선, 역명, 전화, 위도, 경도] */
  stations: [string, number, string, string, number, number][];
  trips: [number, Dir, Day, string, [number, number, number][]][];
  /** [역, 출입구, 위도, 경도, 노드, 스냅, 역 안 도보 추정 m, 엘리베이터, 에스컬레이터, 좌표 근거] */
  exits: [string, string, number, number, number, number, number, boolean, boolean, string][];
  access: RawAccess[];
  transfers: [string, number, Dir, number, Dir, string, number, string[]][];
  holidays: Record<string, string>;
}

export interface Prefs {
  /** true면 확인된 무계단 길만. 자동으로 풀지 않는다. */
  avoidStairs: boolean;
  /** 가장 빠른 길보다 더 걸려도 되는 시간(분) */
  maxExtraMin: number;
  maxWalkM: number;
  maxContinuousWalkM: number;
  /** m/s */
  walkSpeed: number;
  busOnly: boolean;
}
export const DEFAULT_PREFS: Prefs = {
  avoidStairs: true, maxExtraMin: 30, maxWalkM: 1500, maxContinuousWalkM: 1000, walkSpeed: 0.8, busOnly: false,
};

export interface WalkInfo {
  meters: number;
  /** 정류소·병원 좌표와 보행로 사이의 직선 추정 구간 */
  snapMeters: number;
  insideMeters: number;
  stairs: number;
  crossings: number;
  /** 보도 여부가 확인되지 않은 차도 중심선 구간 길이 */
  unknownSidewalkM: number;
  ascentM: number;
  /** 60m 이상 구간의 최대 오르막(%) — 지형 자료 추정 */
  maxSlopePct: number;
  path: [number, number][];
}

export interface Place { name: string; lat: number; lon: number }
export interface StationPoint { station: string; exit: string | null; elevator: boolean; escalator: boolean; tel: string }

export type Leg =
  | { kind: 'walk'; from: string; to: string; seconds: number; walk: WalkInfo; exitFrom?: StationPoint; exitTo?: StationPoint; access?: AccessInfo; accessFrom?: AccessInfo }
  | { kind: 'transfer'; station: string; seconds: number; walk: WalkInfo; access: AccessInfo; toLine: number; toward: string }
  | { kind: 'bus'; options: BusOption[]; from: StopRef; to: StopRef; depart: number; arrive: number; waitSeconds: number; maxWaitSeconds: number; stops: StopRef[]; lastDeparture: number }
  | { kind: 'subway'; line: number; dir: Dir; toward: string; train: string; from: StopRef; to: StopRef; depart: number; arrive: number; waitSeconds: number; stops: StopRef[]; lastDeparture: number };

export interface BusOption { route: string; direction: string; toward: string; headwayMin: number }
export interface StopRef { id: string; name: string; lat: number; lon: number }
export interface AccessInfo { status: 'confirmed' | 'single_source' | 'unverified'; steps: string[]; doors: string[]; elevators: number }

export interface Itinerary {
  legs: Leg[];
  depart: number;
  arrive: number;
  minutes: number;
  walkM: number;
  longestWalkM: number;
  transfers: number;
  stairs: number;
  /** 모든 역 구간이 공식 자료로 무계단 확인되었는가(역을 이용하지 않으면 true) */
  stepFree: boolean;
  elevatorRides: number;
  labels: string[];
}

export type PlanStatus = 'ok' | 'no_step_free' | 'no_service' | 'walk_limit' | 'none';
export interface PlanResult {
  status: PlanStatus;
  recommended: Itinerary | null;
  fastest: Itinerary | null;
  fewestTransfers: Itinerary | null;
  /** 추가시간 한도를 넘지만 더 적게 걷는 길 */
  lessWalkSlower: Itinerary | null;
  all: Itinerary[];
  message: string;
  day: Day;
  stats: { ms: number; labels: number };
}
