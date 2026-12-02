// Рамка плэера YouTube (гл. yt-frame.html). Адзін плэер на рамку.
// Ад старонкі праграмы: { t: 'create', options } і { t: 'call', method, args }.
// Старонцы: 'hello' (рамка гатовая слухаць), 'info' (стан для сінхронных getter-аў), 'ready', 'state', 'error'.
// 'info' ідзе перад кожнай падзеяй: апрацоўшчык падзеі на старонцы адразу бачыць свежы стан плэера.
(() => {
  'use strict';
  const parentOrigin = `http://127.0.0.1:${location.port}`;
  const METHODS = new Set(['loadVideoById', 'cueVideoById', 'playVideo', 'pauseVideo', 'stopVideo', 'seekTo', 'mute', 'unMute', 'setVolume', 'unloadModule']);
  let player = null;
  let ready = false;
  const queue = [];

  const post = (message) => parent.postMessage({ tadewuszYt: 1, ...message }, parentOrigin);

  function info() {
    if (!player || !ready) return;
    try {
      const data = player.getVideoData() || {};
      post({
        t: 'info',
        state: player.getPlayerState(),
        time: player.getCurrentTime() || 0,
        duration: player.getDuration() || 0,
        muted: player.isMuted(),
        videoData: { video_id: data.video_id, title: data.title, author: data.author, isPlayable: data.isPlayable, isLive: data.isLive },
      });
    } catch {
      // Плэер яшчэ не гатовы або ўжо выдалены.
    }
  }

  function call(message) {
    if (!METHODS.has(message.method) || typeof player?.[message.method] !== 'function') return;
    try {
      player[message.method](...(Array.isArray(message.args) ? message.args : []));
    } catch {
      // Тое ж робіць і звычайны плэер: памылка выкліку не ламае старонку.
    }
    info();
  }

  function create(options) {
    if (player) return;
    window.onYouTubeIframeAPIReady = () => {
      player = new YT.Player('player', {
        width: '100%',
        height: '100%',
        videoId: options.videoId,
        ...(options.host ? { host: options.host } : {}),
        // origin — адрас гэтай рамкі: менавіта ён убудоўвае плэер.
        playerVars: { ...(options.playerVars || {}), origin: location.origin },
        events: {
          onReady: () => {
            ready = true;
            info();
            post({ t: 'ready' });
            for (const message of queue.splice(0)) call(message);
          },
          onStateChange: (e) => {
            info();
            post({ t: 'state', data: e.data });
          },
          onError: (e) => {
            info();
            post({ t: 'error', data: e.data });
          },
        },
      });
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => post({ t: 'api-failed' });
    document.head.appendChild(script);
  }

  addEventListener('message', (e) => {
    if (e.source !== parent || e.origin !== parentOrigin || !e.data || e.data.tadewuszYt !== 1) return;
    if (e.data.t === 'create' && e.data.options && typeof e.data.options === 'object') create(e.data.options);
    else if (e.data.t === 'call') {
      if (ready) call(e.data);
      else queue.push(e.data);
    }
  });

  setInterval(info, 200);
  post({ t: 'hello' });
})();
