// Загрузка YouTube IFrame Player API: скрыпт `https://www.youtube.com/iframe_api` аднойчы на старонку
// (на старонках праграмы — у рамцы з адраса localhost, гл. `FramePlayer`).
// Тут — толькі тая частка API, якой мы карыстаемся.

export const PlayerState = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

export interface YTPlayer {
  loadVideoById(options: { videoId: string; startSeconds?: number }): void;
  cueVideoById(options: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  setVolume(volume: number): void;
  getPlayerState(): number;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoData(): { video_id?: string; title?: string; author?: string; isPlayable?: boolean; isLive?: boolean };
  destroy(): void;
  /** Не ў дакументацыі API, але працуе: `unloadModule('captions')` выключае субтытры, уключаныя аўтарам відэа. */
  unloadModule?(name: string): void;
}

export interface YTPlayerOptions {
  width?: number | string;
  height?: number | string;
  videoId?: string;
  host?: string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (e: { target: YTPlayer }) => void;
    onStateChange?: (e: { data: number; target: YTPlayer }) => void;
    onError?: (e: { data: number; target: YTPlayer }) => void;
  };
}

interface YTNamespace {
  Player: new (element: HTMLElement | string, options: YTPlayerOptions) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let loading: Promise<YTNamespace> | null = null;

/**
 * Загрузіць API (адзін раз). Калі скрыпт не загрузіўся за `timeoutMs` — памылка (наступны выклік паспрабуе зноў).
 * На старонках праграмы (адрас 127.0.0.1) плэер ствараецца ў рамцы з адраса localhost (`FramePlayer`):
 * з адраса-IP YouTube не дае ўбудоўваць відэа многіх выдаўцоў (памылка 150).
 */
export function loadYouTubeApi(timeoutMs = 15_000): Promise<YTNamespace> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (frameOrigin()) return Promise.resolve(FRAME_NAMESPACE);
  return loadDirectApi(timeoutMs);
}

function loadDirectApi(timeoutMs: number): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  loading ??= new Promise<YTNamespace>((resolve, reject) => {
    const timer = setTimeout(() => {
      loading = null;
      reject(new Error('YouTube API timeout'));
    }, timeoutMs);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      clearTimeout(timer);
      if (window.YT?.Player) resolve(window.YT);
    };
    if (!document.querySelector('script[data-youtube-api]')) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.dataset.youtubeApi = '1';
      script.onerror = () => {
        clearTimeout(timer);
        script.remove();
        loading = null;
        reject(new Error('YouTube API failed to load'));
      };
      document.head.appendChild(script);
    }
  });
  return loading;
}

/** Адрас рамкі плэера, калі старонка адкрыта з 127.0.0.1 (док і оверлэі праграмы); інакш `null`. */
export function frameOrigin(loc: Pick<Location, 'protocol' | 'hostname' | 'port'> = location): string | null {
  return loc.protocol === 'http:' && loc.hostname === '127.0.0.1' && loc.port ? `http://localhost:${loc.port}` : null;
}

interface FrameMessage {
  tadewuszYt?: number;
  t?: string;
  data?: number;
  state?: number;
  time?: number;
  duration?: number;
  muted?: boolean;
  videoData?: ReturnType<YTPlayer['getVideoData']>;
}

/**
 * Плэер у рамцы web/public/yt-frame.html з тым жа інтэрфейсам, што і плэер YouTube.
 * Каманды ідуць у рамку; стан для сінхронных getter-аў рамка дасылае сама (раз у 200 мс і перад кожнай падзеяй).
 */
class FramePlayer implements YTPlayer {
  private readonly frame: HTMLIFrameElement;
  private readonly origin: string;
  private readonly options: YTPlayerOptions;
  private readonly listener: (e: MessageEvent) => void;
  private state: number = PlayerState.UNSTARTED;
  private time = 0;
  private duration = 0;
  private muted = true;
  private videoData: ReturnType<YTPlayer['getVideoData']> = {};
  private created = false;
  private destroyed = false;

  constructor(element: HTMLElement | string, options: YTPlayerOptions) {
    this.origin = frameOrigin()!;
    this.options = options;
    const target = typeof element === 'string' ? document.getElementById(element) : element;
    const frame = document.createElement('iframe');
    frame.src = `${this.origin}/yt-frame.html`;
    frame.allow = 'autoplay; encrypted-media';
    frame.title = 'YouTube';
    frame.style.border = '0';
    frame.width = String(options.width ?? '100%');
    frame.height = String(options.height ?? '100%');
    this.frame = frame;
    this.listener = (e) => this.receive(e);
    window.addEventListener('message', this.listener);
    if (target) target.replaceWith(frame);
  }

  private receive(e: MessageEvent): void {
    if (this.destroyed || e.source !== this.frame.contentWindow || e.origin !== this.origin) return;
    const m = e.data as FrameMessage;
    if (!m || m.tadewuszYt !== 1) return;
    const events = this.options.events ?? {};
    switch (m.t) {
      case 'hello':
        // Рамка (пера)загрузілася — ствараем плэер. Падзеі застаюцца тут, у рамку ідуць толькі даныя.
        if (this.created) return;
        this.created = true;
        this.post({
          t: 'create',
          options: { videoId: this.options.videoId, host: this.options.host, playerVars: this.options.playerVars ?? {} },
        });
        return;
      case 'info':
        this.state = typeof m.state === 'number' ? m.state : this.state;
        this.time = typeof m.time === 'number' ? m.time : this.time;
        this.duration = typeof m.duration === 'number' ? m.duration : this.duration;
        this.muted = m.muted === true;
        this.videoData = m.videoData ?? {};
        return;
      case 'ready':
        events.onReady?.({ target: this });
        return;
      case 'state':
        if (typeof m.data === 'number') events.onStateChange?.({ data: m.data, target: this });
        return;
      case 'error':
        if (typeof m.data === 'number') events.onError?.({ data: m.data, target: this });
        return;
    }
  }

  private post(message: Record<string, unknown>): void {
    this.frame.contentWindow?.postMessage({ tadewuszYt: 1, ...message }, this.origin);
  }

  private call(method: string, ...args: unknown[]): void {
    if (!this.destroyed) this.post({ t: 'call', method, args });
  }

  loadVideoById(options: { videoId: string; startSeconds?: number }): void {
    // Да адказу рамкі getter-ы не павінны паказваць мінулае відэа.
    this.state = PlayerState.UNSTARTED;
    this.time = options.startSeconds ?? 0;
    this.call('loadVideoById', options);
  }
  cueVideoById(options: { videoId: string; startSeconds?: number }): void {
    this.state = PlayerState.UNSTARTED;
    this.time = options.startSeconds ?? 0;
    this.call('cueVideoById', options);
  }
  playVideo(): void {
    this.call('playVideo');
  }
  pauseVideo(): void {
    this.call('pauseVideo');
  }
  stopVideo(): void {
    this.call('stopVideo');
  }
  seekTo(seconds: number, allowSeekAhead: boolean): void {
    this.time = seconds;
    this.call('seekTo', seconds, allowSeekAhead);
  }
  mute(): void {
    this.muted = true;
    this.call('mute');
  }
  unMute(): void {
    this.muted = false;
    this.call('unMute');
  }
  isMuted(): boolean {
    return this.muted;
  }
  setVolume(volume: number): void {
    this.call('setVolume', volume);
  }
  getPlayerState(): number {
    return this.state;
  }
  getCurrentTime(): number {
    return this.time;
  }
  getDuration(): number {
    return this.duration;
  }
  getVideoData(): ReturnType<YTPlayer['getVideoData']> {
    return this.videoData;
  }
  unloadModule(name: string): void {
    this.call('unloadModule', name);
  }
  destroy(): void {
    this.destroyed = true;
    window.removeEventListener('message', this.listener);
    this.frame.remove();
  }
}

const FRAME_NAMESPACE: YTNamespace = { Player: FramePlayer };

/** Агульныя параметры плэера: без кнопак і падказак, без поўнаэкраннага рэжыму, з правільным origin. */
export function playerVars(extra: Record<string, string | number> = {}): Record<string, string | number> {
  return {
    controls: 0,
    disablekb: 1,
    fs: 0,
    iv_load_policy: 3,
    modestbranding: 1,
    playsinline: 1,
    rel: 0,
    origin: location.origin,
    ...extra,
  };
}
