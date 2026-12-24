// Inställningar och inloggningar. Sparas på telefonen, var och en under sin egen nyckel.

const store = (key, defaults) => ({
  get() {
    try {
      return { ...defaults, ...JSON.parse(localStorage.getItem(key)) };
    } catch {
      return { ...defaults };
    }
  },
  set(change) {
    localStorage.setItem(key, JSON.stringify({ ...this.get(), ...change }));
  },
});

export const videoSettings = store('alpinecam-video', { height: 1080, fps: 60 });

/** `expired` när inloggningen har gått ut och behöver göras om. `dismissed` är pass som inte ska hämtas igen. */
export const coachenSettings = store('alpinecam-coachen', {
  url: '', username: '', token: null, expired: false, lastSync: 0, dismissed: [],
});

/** Googles åtkomst gäller en timme. `connected` ligger kvar efter det. */
export const youtubeSettings = store('alpinecam-youtube', { connected: false, token: null, expiresAt: 0, wifiOnly: true });
