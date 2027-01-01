const {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback
} = React;
const RB = window.ReactBits || {};
const {
  SplashCursor,
  SpotlightCard,
  LatticeLoader,
  Counter
} = RB;
const API_BASE = window.location.port === '5173' || window.location.protocol === 'file:' ? 'http://localhost:3001/api' : '/api';

// Version de l'interface (affichée en en-tête) : permet de voir d'un coup d'œil
// si la page ouverte est bien la dernière, ou une version restée en cache.
const UI_VERSION = 'r2026-12-17-design-book-7';
const api = (path, opts = {}) => fetch(`${API_BASE}${path}`, {
  credentials: 'include',
  ...opts
});
async function lireJsonApi(response, contexte = 'Requête API') {
  const type = response.headers.get('content-type') || '';
  if (!/\b(?:application\/json|application\/[\w.+-]+\+json)\b/i.test(type)) {
    throw new Error(contexte + ' : réponse non JSON (HTTP ' + response.status + '). Vérifie la connexion et la configuration du serveur.');
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(contexte + ' : réponse JSON invalide (HTTP ' + response.status + ').');
  }
  if (!response.ok || data?.success === false || data?.error) {
    const detail = typeof data?.error === 'string' ? data.error : 'HTTP ' + response.status;
    throw new Error(contexte + ' : ' + detail);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(contexte + ' : format de réponse inattendu.');
  }
  return data;
}
const REDUCED = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Moteur Sonore Professionnel (Web Audio API natif - sans dépendance externe)
const SoundEngine = {
  _ctx: null,
  _muted: (() => {
    try {
      return typeof window !== 'undefined' && localStorage.getItem('5trade_muted') === '1';
    } catch {
      return false;
    }
  })(),
  isMuted() {
    return this._muted;
  },
  toggleMute() {
    this._muted = !this._muted;
    try {
      if (typeof window !== 'undefined') localStorage.setItem('5trade_muted', this._muted ? '1' : '0');
    } catch {}
    return this._muted;
  },
  _getCtx() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this._ctx) this._ctx = new AudioCtx();
    if (this._ctx.state === 'suspended') this._ctx.resume();
    return this._ctx;
  },
  playSignal() {
    if (this._muted) return;
    try {
      const ctx = this._getCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.35);
    } catch {}
  },
  playTrade() {
    if (this._muted) return;
    try {
      const ctx = this._getCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.08);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    } catch {}
  }
};

/* ══════════════ Primitives animées ══════════════ */

function Reveal({
  children,
  delay = 0,
  className = '',
  style = {}
}) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (REDUCED()) {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setSeen(true);
        io.disconnect();
      }
    }, {
      threshold: 0.12,
      rootMargin: '0px 0px -40px'
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return /*#__PURE__*/React.createElement("div", {
    ref: ref,
    className: `reveal ${seen ? 'in' : ''} ${className}`,
    style: {
      transitionDelay: `${delay}ms`,
      ...style
    }
  }, children);
}
function Tilt({
  children,
  max = 9,
  scale = 1.015,
  className = '',
  style = {}
}) {
  const ref = useRef(null);
  const onMove = e => {
    const el = ref.current;
    if (!el || REDUCED()) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(900px) rotateY(${px * max * 2}deg) rotateX(${-py * max * 2}deg) scale(${scale})`;
  };
  const reset = () => {
    if (ref.current) ref.current.style.transform = '';
  };
  return /*#__PURE__*/React.createElement("div", {
    ref: ref,
    className: `tilt ${className}`,
    style: style,
    onMouseMove: onMove,
    onMouseLeave: reset
  }, children);
}
function Skeleton({
  h = 14,
  w = '100%',
  r = 8,
  style = {}
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: "skel",
    style: {
      height: h,
      width: w,
      borderRadius: r,
      ...style
    }
  });
}
function Spinner({
  size = 16,
  color = '#fff'
}) {
  return /*#__PURE__*/React.createElement("span", {
    className: "spin",
    style: {
      width: size,
      height: size,
      borderTopColor: color
    }
  });
}

/* Curseur animé : halo + anneau + point, ripples au clic */
function CursorFX() {
  useEffect(() => {
    if (REDUCED()) return;
    if (window.matchMedia('(hover: none), (pointer: coarse)').matches) return;
    const glow = document.getElementById('fx-glow');
    const ring = document.getElementById('fx-ring');
    const dot = document.getElementById('fx-dot');
    if (!glow || !ring || !dot) return;
    let mx = window.innerWidth / 2,
      my = window.innerHeight / 2;
    let gx = mx,
      gy = my,
      rx = mx,
      ry = my,
      raf = 0;
    const onMove = e => {
      mx = e.clientX;
      my = e.clientY;
      dot.style.transform = `translate(${mx}px,${my}px) translate(-50%,-50%)`;
    };
    const onOver = e => {
      const t = e.target.closest('button, a, input, select, textarea, .drop, .tilt');
      ring.style.width = t ? '52px' : '36px';
      ring.style.height = t ? '52px' : '36px';
    };
    const onDown = e => {
      ring.classList.add('click');
      const sp = document.createElement('span');
      sp.className = 'fx-ripple';
      sp.style.left = e.clientX + 'px';
      sp.style.top = e.clientY + 'px';
      document.body.appendChild(sp);
      setTimeout(() => sp.remove(), 760);
    };
    const onUp = () => ring.classList.remove('click');
    const loop = () => {
      gx += (mx - gx) * 0.10;
      gy += (my - gy) * 0.10;
      rx += (mx - rx) * 0.22;
      ry += (my - ry) * 0.22;
      glow.style.transform = `translate(${gx}px,${gy}px) translate(-50%,-50%)`;
      ring.style.transform = `translate(${rx}px,${ry}px) translate(-50%,-50%)`;
      raf = requestAnimationFrame(loop);
    };
    glow.style.opacity = '1';
    window.addEventListener('mousemove', onMove, {
      passive: true
    });
    window.addEventListener('mouseover', onOver, {
      passive: true
    });
    window.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    loop();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseover', onOver);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    id: "fx-glow"
  }), /*#__PURE__*/React.createElement("div", {
    id: "fx-ring"
  }), /*#__PURE__*/React.createElement("div", {
    id: "fx-dot"
  }));
}

/* Loader 3D — cube en rotation */
function Loader3D({
  size = 42,
  label = ''
}) {
  const half = size / 2;
  return /*#__PURE__*/React.createElement("span", {
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "cube-wrap",
    style: {
      width: size,
      height: size
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "cube",
    style: {
      '--d': `${half}px`
    }
  }, [0, 1, 2, 3, 4, 5].map(i => /*#__PURE__*/React.createElement("b", {
    key: i
  })))), label && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)',
      fontSize: 13
    }
  }, label));
}

/* Validation 3D — coche animée */
function Check3D({
  label = 'Vérifié'
}) {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 14,
      padding: '10px 0'
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "check3d"
  }, /*#__PURE__*/React.createElement("span", {
    className: "check-ring"
  }), /*#__PURE__*/React.createElement("i", {
    className: "fas fa-check"
  })), /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#6ee7b7',
      fontSize: 13.5,
      fontWeight: 600
    }
  }, label));
}
function ActionBadge({
  action
}) {
  const map = {
    BUY: {
      bg: 'rgba(16,185,129,.16)',
      fg: '#34d399',
      br: 'rgba(16,185,129,.4)',
      ic: 'fa-arrow-trend-up'
    },
    SELL: {
      bg: 'rgba(239,68,68,.16)',
      fg: '#f87171',
      br: 'rgba(239,68,68,.4)',
      ic: 'fa-arrow-trend-down'
    },
    HOLD: {
      bg: 'rgba(245,158,11,.16)',
      fg: '#fbbf24',
      br: 'rgba(245,158,11,.4)',
      ic: 'fa-pause'
    },
    WAIT: {
      bg: 'rgba(148,163,184,.16)',
      fg: '#cbd5e1',
      br: 'rgba(148,163,184,.35)',
      ic: 'fa-hourglass-half'
    }
  };
  const s = map[action] || map.HOLD;
  return /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: s.bg,
      color: s.fg,
      border: `1px solid ${s.br}`
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${s.ic}`
  }), action);
}
function StatTile({
  icon,
  label,
  value,
  decimals = 0,
  suffix = '',
  color = 'var(--accent)'
}) {
  return /*#__PURE__*/React.createElement("div", {
    className: "panel pro-stat-tile"
  }, /*#__PURE__*/React.createElement("div", {
    className: "pro-stat-label"
  }, /*#__PURE__*/React.createElement("span", {
    className: "pro-stat-icon",
    style: {
      color
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${icon}`,
    "aria-hidden": "true"
  })), label), /*#__PURE__*/React.createElement("strong", null, typeof value !== 'number' || !Number.isFinite(value) ? '—' : `${value.toFixed(decimals)}${suffix}`));
}

/* ══════════════ MASCOTTE ANIMÉE ══════════════ */

function AuthMascot({
  mode = 'login',
  focus = null
}) {
  const covering = focus === 'password';
  const lookingUp = focus === 'username' || focus === 'email' || covering;
  const look = focus === 'username' ? -3 : focus === 'email' ? 0 : covering ? 0 : 3;
  return /*#__PURE__*/React.createElement("div", {
    className: "mascot-bob",
    style: {
      display: 'flex',
      justifyContent: 'center',
      marginBottom: -4
    }
  }, /*#__PURE__*/React.createElement("svg", {
    viewBox: "0 0 200 214",
    width: "152",
    height: "163",
    className: `mascot ${mode}`,
    role: "img",
    "aria-label": "Assistant 5trade"
  }, /*#__PURE__*/React.createElement("defs", null, /*#__PURE__*/React.createElement("linearGradient", {
    id: "mBody",
    x1: "0",
    y1: "0",
    x2: "1",
    y2: "1"
  }, /*#__PURE__*/React.createElement("stop", {
    offset: "0",
    stopColor: "#55677f"
  }), /*#__PURE__*/React.createElement("stop", {
    offset: "1",
    stopColor: "#2c3648"
  })), /*#__PURE__*/React.createElement("linearGradient", {
    id: "mHead",
    x1: "0",
    y1: "0",
    x2: "0",
    y2: "1"
  }, /*#__PURE__*/React.createElement("stop", {
    offset: "0",
    stopColor: "#1b2434"
  }), /*#__PURE__*/React.createElement("stop", {
    offset: "1",
    stopColor: "#121826"
  })), /*#__PURE__*/React.createElement("radialGradient", {
    id: "mGlow",
    cx: "50%",
    cy: "50%"
  }, /*#__PURE__*/React.createElement("stop", {
    offset: "0",
    stopColor: "rgba(37,99,235,.15)"
  }), /*#__PURE__*/React.createElement("stop", {
    offset: "1",
    stopColor: "rgba(37,99,235,0)"
  }))), /*#__PURE__*/React.createElement("ellipse", {
    cx: "100",
    cy: "206",
    rx: "56",
    ry: "10",
    fill: "rgba(37,99,235,.07)"
  }), /*#__PURE__*/React.createElement("circle", {
    cx: "100",
    cy: "96",
    r: "86",
    fill: "url(#mGlow)"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M62 205 C62 152 78 130 100 130 C122 130 138 152 138 205 Z",
    fill: "url(#mBody)"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M100 130 L100 205",
    stroke: "rgba(255,255,255,.13)",
    strokeWidth: "1.4"
  }), /*#__PURE__*/React.createElement("g", {
    style: {
      opacity: covering ? 0 : 1,
      transition: 'opacity .35s ease'
    }
  }, /*#__PURE__*/React.createElement("path", {
    d: "M64 144 C47 154 41 170 46 185",
    stroke: "#3d4c66",
    strokeWidth: "12",
    fill: "none",
    strokeLinecap: "round"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M136 144 C153 154 159 170 154 185",
    stroke: "#3d4c66",
    strokeWidth: "12",
    fill: "none",
    strokeLinecap: "round"
  })), /*#__PURE__*/React.createElement("circle", {
    cx: "100",
    cy: "84",
    r: "45",
    fill: "url(#mHead)",
    stroke: "rgba(148,163,184,.3)",
    strokeWidth: "1.6"
  }), /*#__PURE__*/React.createElement("path", {
    d: "M55 76 C57 46 78 31 100 31 C122 31 143 46 145 76 C131 63 118 59 100 59 C82 59 69 63 55 76 Z",
    fill: "url(#mBody)"
  }), /*#__PURE__*/React.createElement("g", {
    className: "blink",
    style: {
      transformOrigin: '100px 82px',
      transformBox: 'view-box'
    }
  }, /*#__PURE__*/React.createElement("ellipse", {
    cx: "86",
    cy: "82",
    rx: "10.5",
    ry: "11.5",
    fill: "#080c14",
    stroke: "rgba(148,163,184,.4)",
    strokeWidth: "1.2"
  }), /*#__PURE__*/React.createElement("ellipse", {
    cx: "114",
    cy: "82",
    rx: "10.5",
    ry: "11.5",
    fill: "#080c14",
    stroke: "rgba(148,163,184,.4)",
    strokeWidth: "1.2"
  })), /*#__PURE__*/React.createElement("g", {
    style: {
      transform: `translate(${look}px,${lookingUp ? -1.5 : 1.5}px)`,
      transition: 'transform .5s cubic-bezier(.3,1,.3,1)'
    }
  }, /*#__PURE__*/React.createElement("circle", {
    cx: "86",
    cy: "82",
    r: "4.6",
    fill: "#7fa8d8"
  }), /*#__PURE__*/React.createElement("circle", {
    cx: "114",
    cy: "82",
    r: "4.6",
    fill: "#7fa8d8"
  })), /*#__PURE__*/React.createElement("g", {
    style: {
      opacity: covering ? 1 : 0,
      transform: `scale(${covering ? 1 : 0.55})`,
      transformOrigin: '100px 84px',
      transformBox: 'view-box',
      transition: 'opacity .26s, transform .34s cubic-bezier(.2,.9,.2,1)'
    }
  }, /*#__PURE__*/React.createElement("circle", {
    cx: "85",
    cy: "80",
    r: "15",
    fill: "#3d4c66"
  }), /*#__PURE__*/React.createElement("circle", {
    cx: "115",
    cy: "80",
    r: "15",
    fill: "#3d4c66"
  }), /*#__PURE__*/React.createElement("circle", {
    cx: "85",
    cy: "80",
    r: "15",
    fill: "none",
    stroke: "rgba(255,255,255,.2)",
    strokeWidth: "1.2"
  }), /*#__PURE__*/React.createElement("circle", {
    cx: "115",
    cy: "80",
    r: "15",
    fill: "none",
    stroke: "rgba(255,255,255,.2)",
    strokeWidth: "1.2"
  })), /*#__PURE__*/React.createElement("path", {
    d: covering ? 'M92 106 Q100 100 108 106' : mode === 'signup' ? 'M88 101 Q100 113 112 101' : 'M90 104 Q100 109 110 104',
    stroke: "#8dc0ff",
    strokeWidth: "3",
    fill: "none",
    strokeLinecap: "round",
    style: {
      transition: 'transform .3s'
    }
  })));
}

/* ══════════════ AUTH ══════════════ */

function Auth({
  onLogin
}) {
  const [mode, setMode] = useState('login');
  const [step, setStep] = useState('creds');
  const [form, setForm] = useState({
    username: '',
    email: '',
    password: '',
    termsAccepted: false
  });
  const [resetForm, setResetForm] = useState({
    email: '',
    token: '',
    password: ''
  });
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [ctx, setCtx] = useState({
    username: '',
    purpose: '',
    email: ''
  });
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [tick, setTick] = useState(0);
  const [focus, setFocus] = useState(null);
  const [ok, setOk] = useState(false);
  const boxes = useRef([]);
  useEffect(() => {
    api('/account-exists').then(r => r.json()).then(d => {
      if (d.exists) setMode('login');else {
        setMode('signup');
      }
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);
  const submitCreds = async e => {
    e.preventDefault();
    if (mode === 'signup' && !form.termsAccepted) {
      setErr("Veuillez accepter les CGU et l'avertissement sur les risques financiers.");
      return;
    }
    setBusy(true);
    setErr('');
    setInfo('');
    try {
      const endpoint = mode === 'signup' ? '/signup' : '/login';
      let r = await api(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(form)
      });
      let d = await r.json();
      // Fallback SaaS multi-utilisateur si le compte propriétaire existe déjà
      if (mode === 'signup' && r.status === 409) {
        r = await api('/auth/register', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(form)
        });
        d = await r.json();
      }
      if (d.success && d.otpRequired) {
        setCtx({
          username: form.username,
          purpose: d.purpose,
          email: d.email
        });
        setDigits(['', '', '', '', '', '']);
        setStep('otp');
        setCooldown(60);
        setInfo(`Code envoyé à ${d.email}`);
        setTimeout(() => boxes.current[0] && boxes.current[0].focus(), 120);
      } else if (d.success && d.user) onLogin(d.user);else setErr(d.error || 'Erreur');
    } catch {
      setErr('Serveur injoignable');
    } finally {
      setBusy(false);
    }
  };
  const submitForgot = async e => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setInfo('');
    try {
      const r = await api('/auth/forgot-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: resetForm.email
        })
      });
      const d = await r.json();
      if (d.success) {
        setInfo(d.message || 'Si un compte correspond, un lien de réinitialisation a été envoyé.');
        setStep('reset');
      } else setErr(d.error || 'Erreur');
    } catch {
      setErr('Serveur injoignable');
    } finally {
      setBusy(false);
    }
  };
  const submitReset = async e => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setInfo('');
    try {
      const r = await api('/auth/reset-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          token: resetForm.token,
          password: resetForm.password
        })
      });
      const d = await r.json();
      if (d.success) {
        setInfo(d.message || 'Mot de passe mis à jour. Connectez-vous.');
        setStep('creds');
        setMode('login');
        setResetForm({
          email: '',
          token: '',
          password: ''
        });
      } else setErr(d.error || 'Erreur');
    } catch {
      setErr('Serveur injoignable');
    } finally {
      setBusy(false);
    }
  };
  const setDigit = (i, v) => {
    const c = v.replace(/\D/g, '');
    if (!c) {
      const n = [...digits];
      n[i] = '';
      setDigits(n);
      return;
    }
    if (c.length > 1) {
      // coller le code complet
      const n = [...digits];
      c.slice(0, 6).split('').forEach((ch, k) => {
        if (i + k < 6) n[i + k] = ch;
      });
      setDigits(n);
      const last = Math.min(i + c.length, 5);
      boxes.current[last] && boxes.current[last].focus();
      return;
    }
    const n = [...digits];
    n[i] = c;
    setDigits(n);
    if (i < 5) boxes.current[i + 1] && boxes.current[i + 1].focus();
  };
  const onKey = (i, e) => {
    if (e.key === 'Backspace' && !digits[i] && i > 0) boxes.current[i - 1] && boxes.current[i - 1].focus();
    if (e.key === 'ArrowLeft' && i > 0) boxes.current[i - 1].focus();
    if (e.key === 'ArrowRight' && i < 5) boxes.current[i + 1].focus();
  };
  const code = digits.join('');
  const submitOtp = async e => {
    if (e) e.preventDefault();
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api('/verify-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          username: ctx.username,
          code,
          purpose: ctx.purpose
        })
      });
      const d = await r.json();
      if (d.success) {
        setOk(true);
        setTimeout(() => onLogin(d.user), 1150);
      } else {
        setErr(d.error || 'Code invalide');
        setDigits(['', '', '', '', '', '']);
        boxes.current[0] && boxes.current[0].focus();
      }
    } catch {
      setErr('Serveur injoignable');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (code.length === 6) submitOtp();
  }, [code]);
  const resend = async () => {
    if (cooldown > 0) return;
    setErr('');
    try {
      const r = await api('/resend-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          username: ctx.username,
          purpose: ctx.purpose
        })
      });
      const d = await r.json();
      if (d.success) {
        setInfo(`Nouveau code envoyé à ${d.email}`);
        setCooldown(60);
      } else setErr(d.error || 'Erreur');
    } catch {
      setErr('Serveur injoignable');
    }
  };
  const pwd = form.password || '';
  const strength = (pwd.length >= 8 ? 1 : 0) + (/[A-Z]/.test(pwd) ? 1 : 0) + (/[a-z]/.test(pwd) ? 1 : 0) + (/[0-9]/.test(pwd) ? 1 : 0) + (/[^A-Za-z0-9]/.test(pwd) ? 1 : 0);
  return /*#__PURE__*/React.createElement("div", {
    className: "pro-auth"
  }, /*#__PURE__*/React.createElement("aside", {
    className: "pro-auth-editorial",
    "aria-label": "Pr\xE9sentation de 5TRADE"
  }, /*#__PURE__*/React.createElement("div", {
    className: "pro-auth-brand"
  }, /*#__PURE__*/React.createElement("span", null, "5"), "TRADE ", /*#__PURE__*/React.createElement("small", null, "WORKSTATION")), /*#__PURE__*/React.createElement("div", {
    className: "pro-auth-copy"
  }, /*#__PURE__*/React.createElement("div", {
    className: "pro-kicker"
  }, "RECHERCHE \xB7 DISCIPLINE \xB7 EX\xC9CUTION"), /*#__PURE__*/React.createElement("h1", null, "Comprendre le march\xE9.", /*#__PURE__*/React.createElement("br", null), /*#__PURE__*/React.createElement("span", null, "Ma\xEEtriser le risque.")), /*#__PURE__*/React.createElement("p", null, "Un espace de travail pour r\xE9unir l'analyse des march\xE9s, les strat\xE9gies, les observations et la gestion du risque."), /*#__PURE__*/React.createElement("div", {
    className: "pro-auth-chart"
  }, /*#__PURE__*/React.createElement("svg", {
    viewBox: "0 0 420 190",
    role: "img",
    "aria-label": "Exemple de chandeliers, sans cotations r\xE9elles"
  }, /*#__PURE__*/React.createElement("g", {
    stroke: "var(--border)",
    strokeWidth: "1"
  }, [35, 70, 105, 140, 175].map(y => /*#__PURE__*/React.createElement("line", {
    key: y,
    x1: "12",
    x2: "408",
    y1: y,
    y2: y
  }))), /*#__PURE__*/React.createElement("rect", {
    x: "12",
    y: "126",
    width: "396",
    height: "22",
    fill: "var(--ok)",
    opacity: ".12"
  }), /*#__PURE__*/React.createElement("line", {
    x1: "12",
    x2: "408",
    y1: "43",
    y2: "43",
    stroke: "var(--bad)",
    strokeDasharray: "5 4"
  }), [135, 120, 128, 100, 90, 107, 77, 60, 84, 72, 100, 115, 132, 105, 91, 112, 98, 80, 93].map((v, i, a) => {
    const o = i ? a[i - 1] : 145,
      c = v,
      col = c < o ? "var(--ok)" : "var(--bad)",
      x = 22 + i * 20;
    return /*#__PURE__*/React.createElement("g", {
      key: i,
      stroke: col,
      fill: col
    }, /*#__PURE__*/React.createElement("line", {
      x1: x,
      x2: x,
      y1: Math.min(o, c) - 8,
      y2: Math.max(o, c) + 8
    }), /*#__PURE__*/React.createElement("rect", {
      x: x - 4,
      y: Math.min(o, c),
      width: "8",
      height: Math.max(2, Math.abs(o - c))
    }));
  }), /*#__PURE__*/React.createElement("text", {
    x: "16",
    y: "35",
    fill: "var(--bad)",
    fontSize: "9"
  }, "R\xC9SISTANCE"), /*#__PURE__*/React.createElement("text", {
    x: "16",
    y: "143",
    fill: "var(--ok)",
    fontSize: "9"
  }, "DEMANDE")), /*#__PURE__*/React.createElement("small", null, "Illustration \xB7 aucune cotation r\xE9elle")), /*#__PURE__*/React.createElement("div", {
    className: "pro-auth-features"
  }, [['fa-chart-line', 'Analyse multi-timeframe', 'Structure et données de marché'], ['fa-book-open', 'Recherche stratégique', 'Règles, preuves et historique'], ['fa-shield-halved', 'Contrôle du risque', 'Décisions documentées, sans promesse de rendement']].map(([icon, title, detail]) => /*#__PURE__*/React.createElement("div", {
    key: title
  }, /*#__PURE__*/React.createElement("i", {
    className: 'fas ' + icon,
    "aria-hidden": "true"
  }), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("strong", null, title), /*#__PURE__*/React.createElement("small", null, detail)))))), /*#__PURE__*/React.createElement("footer", null, "5TRADE \xB7 Observation et recherche de march\xE9")), /*#__PURE__*/React.createElement("main", {
    className: "pro-auth-main"
  }, /*#__PURE__*/React.createElement("div", {
    className: "pro-auth-form"
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel pro-auth-panel"
  }, /*#__PURE__*/React.createElement("div", {
    className: "auth-card",
    style: {
      position: 'relative',
      overflow: 'hidden'
    }
  }, ok && /*#__PURE__*/React.createElement("div", {
    className: "modal-veil",
    style: {
      position: 'absolute',
      inset: 0,
      zIndex: 9,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(7,10,17,.9)',
      backdropFilter: 'blur(8px)',
      borderRadius: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "modal-card"
  }, /*#__PURE__*/React.createElement(Check3D, {
    label: "Identit\xE9 v\xE9rifi\xE9e"
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: 'center',
      marginBottom: 18
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "auth-title",
    style: {
      fontSize: 26,
      fontWeight: 800,
      letterSpacing: '-.6px',
      color: 'var(--txt)',
      lineHeight: 1.15
    }
  }, step === "otp" ? "Vérification" : mode === "login" ? "Bienvenue" : "Créer un compte"), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 6,
      fontSize: 12.5,
      color: 'var(--muted)',
      lineHeight: 1.45
    }
  }, "Acc\xE9dez \xE0 votre espace s\xE9curis\xE9")), /*#__PURE__*/React.createElement("div", {
    className: "pro-auth-step"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-lock",
    "aria-hidden": "true"
  }), step === 'otp' ? 'Vérification de sécurité' : mode === 'login' ? 'Accéder à votre espace' : 'Créer votre espace'), step === 'creds' && /*#__PURE__*/React.createElement("div", {
    className: "authpane",
    key: mode
  }, /*#__PURE__*/React.createElement("div", {
    className: "seg",
    role: "tablist",
    "aria-label": "Connexion ou inscription",
    style: {
      marginBottom: 16
    }
  }, ['login', 'signup'].map(m => /*#__PURE__*/React.createElement("button", {
    key: m,
    className: `seg-item ${mode === m ? 'on' : ''}`,
    type: "button",
    role: "tab",
    "aria-selected": mode === m,
    onClick: () => {
      setMode(m);
      setErr('');
      setInfo('');
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${m === 'login' ? 'fa-right-to-bracket' : 'fa-user-plus'}`,
    "aria-hidden": "true"
  }), m === 'login' ? 'Connexion' : 'Inscription'))), /*#__PURE__*/React.createElement("form", {
    onSubmit: submitCreds
  }, /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    htmlFor: "auth-user"
  }, "Nom d'utilisateur"), /*#__PURE__*/React.createElement("input", {
    id: "auth-user",
    autoComplete: "username",
    className: "fld",
    value: form.username,
    autoFocus: true,
    required: true,
    onFocus: () => setFocus('username'),
    onBlur: () => setFocus(null),
    onChange: e => setForm({
      ...form,
      username: e.target.value
    })
  }), mode === 'signup' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    htmlFor: "auth-email"
  }, "Email de v\xE9rification"), /*#__PURE__*/React.createElement("input", {
    id: "auth-email",
    autoComplete: "email",
    className: "fld",
    type: "email",
    required: true,
    value: form.email,
    onFocus: () => setFocus('email'),
    onBlur: () => setFocus(null),
    onChange: e => setForm({
      ...form,
      email: e.target.value
    })
  })), /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    htmlFor: "auth-password"
  }, "Mot de passe"), /*#__PURE__*/React.createElement("input", {
    id: "auth-password",
    autoComplete: mode === 'login' ? 'current-password' : 'new-password',
    className: "fld",
    type: "password",
    value: form.password,
    required: true,
    onFocus: () => setFocus('password'),
    onBlur: () => setFocus(null),
    onChange: e => setForm({
      ...form,
      password: e.target.value
    })
  }), mode === 'signup' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 5,
      marginTop: 9
    }
  }, [0, 1, 2, 3, 4].map(i => /*#__PURE__*/React.createElement("span", {
    key: i,
    style: {
      flex: 1,
      height: 4,
      borderRadius: 9,
      background: i < strength ? strength <= 2 ? '#ef4444' : strength <= 3 ? '#f59e0b' : '#10b981' : 'rgba(27,36,51,.9)',
      transition: 'background .3s'
    }
  }))), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      marginTop: 7,
      lineHeight: 1.5
    }
  }, "8 caract\xE8res minimum, avec majuscule, minuscule et chiffre. Un code de v\xE9rification sera envoy\xE9 par email."), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'flex',
      alignItems: 'flex-start',
      gap: 8,
      marginTop: 10,
      fontSize: 11,
      color: 'var(--muted)',
      lineHeight: 1.45,
      cursor: 'pointer'
    }
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: !!form.termsAccepted,
    onChange: e => setForm({
      ...form,
      termsAccepted: e.target.checked
    }),
    style: {
      marginTop: 2
    },
    required: true
  }), /*#__PURE__*/React.createElement("span", null, "J'accepte les CGU/CGV et reconnais que 5TRADE est un outil d'analyse technique sans conseil en investissement. Le trading comporte un risque \xE9lev\xE9 de perte en capital."))), err && /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(239,68,68,.12)',
      border: '1px solid rgba(239,68,68,.35)',
      color: '#fca5a5',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-exclamation",
    style: {
      marginRight: 7
    }
  }), err), info && /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(16,185,129,.1)',
      border: '1px solid rgba(16,185,129,.3)',
      color: '#6ee7b7',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-check",
    style: {
      marginRight: 7
    }
  }), info), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    type: "submit",
    disabled: busy,
    style: {
      width: '100%',
      marginTop: 16
    }
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: `fas ${mode === 'login' ? 'fa-right-to-bracket' : 'fa-user-plus'}`
  }), mode === 'login' ? 'Se connecter' : "S'inscrire"), mode === 'login' && /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: 'center',
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    style: {
      fontSize: 11.5
    },
    onClick: () => {
      setStep('forgot');
      setErr('');
      setInfo('');
    }
  }, "Mot de passe oubli\xE9 ?")))), step === 'forgot' && /*#__PURE__*/React.createElement("form", {
    onSubmit: submitForgot,
    className: "authpane",
    key: "forgot"
  }, /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)',
      marginBottom: 12,
      lineHeight: 1.5
    }
  }, "Indiquez l'adresse email de votre compte pour recevoir un jeton de r\xE9initialisation (valide 30 min)."), /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    htmlFor: "forgot-email"
  }, "Adresse email"), /*#__PURE__*/React.createElement("input", {
    id: "forgot-email",
    type: "email",
    className: "fld",
    required: true,
    value: resetForm.email,
    onChange: e => setResetForm({
      ...resetForm,
      email: e.target.value
    })
  }), err && /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(239,68,68,.12)',
      border: '1px solid rgba(239,68,68,.35)',
      color: '#fca5a5',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13
    }
  }, err), info && /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(16,185,129,.1)',
      border: '1px solid rgba(16,185,129,.3)',
      color: '#6ee7b7',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13
    }
  }, info), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    type: "submit",
    disabled: busy,
    style: {
      width: '100%',
      marginTop: 14
    }
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-envelope"
  }), " Envoyer le lien"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    onClick: () => {
      setStep('creds');
      setErr('');
      setInfo('');
    }
  }, "Retour connexion"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    onClick: () => {
      setStep('reset');
      setErr('');
    }
  }, "J'ai d\xE9j\xE0 un jeton"))), step === 'reset' && /*#__PURE__*/React.createElement("form", {
    onSubmit: submitReset,
    className: "authpane",
    key: "reset"
  }, /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    htmlFor: "reset-token"
  }, "Jeton re\xE7u par email"), /*#__PURE__*/React.createElement("input", {
    id: "reset-token",
    type: "text",
    className: "fld",
    required: true,
    value: resetForm.token,
    onChange: e => setResetForm({
      ...resetForm,
      token: e.target.value
    })
  }), /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    htmlFor: "reset-pass"
  }, "Nouveau mot de passe"), /*#__PURE__*/React.createElement("input", {
    id: "reset-pass",
    type: "password",
    className: "fld",
    required: true,
    value: resetForm.password,
    onChange: e => setResetForm({
      ...resetForm,
      password: e.target.value
    })
  }), err && /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(239,68,68,.12)',
      border: '1px solid rgba(239,68,68,.35)',
      color: '#fca5a5',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13
    }
  }, err), info && /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(16,185,129,.1)',
      border: '1px solid rgba(16,185,129,.3)',
      color: '#6ee7b7',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13
    }
  }, info), /*#__PURE__*/React.createElement("button", {
    className: "btn ok",
    type: "submit",
    disabled: busy,
    style: {
      width: '100%',
      marginTop: 14
    }
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-key"
  }), " R\xE9initialiser le mot de passe"), /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: 'center',
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    onClick: () => {
      setStep('creds');
      setErr('');
      setInfo('');
    }
  }, "Retour connexion"))), step === 'otp' && /*#__PURE__*/React.createElement("form", {
    onSubmit: submitOtp,
    className: "authpane",
    key: "otp"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: 'center',
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "floaty",
    style: {
      display: 'inline-flex',
      width: 52,
      height: 52,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(37,99,235,.14)',
      border: '1px solid rgba(37,99,235,.3)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-shield-halved",
    style: {
      fontSize: 21,
      color: '#60a5fa'
    }
  })), /*#__PURE__*/React.createElement("p", {
    style: {
      color: 'var(--muted)',
      fontSize: 13,
      marginTop: 11,
      lineHeight: 1.6
    }
  }, "Saisissez le code \xE0 6 chiffres envoy\xE9 \xE0", /*#__PURE__*/React.createElement("br", null), /*#__PURE__*/React.createElement("b", {
    style: {
      color: 'var(--txt)'
    }
  }, ctx.email))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      justifyContent: 'center'
    }
  }, digits.map((d, i) => /*#__PURE__*/React.createElement("input", {
    key: i,
    ref: el => boxes.current[i] = el,
    className: `otp-box otp-in ${d ? 'filled' : ''}`,
    style: {
      animationDelay: `${i * 55}ms`
    },
    value: d,
    "aria-label": 'Chiffre ' + (i + 1) + ' du code',
    inputMode: "numeric",
    maxLength: 6,
    autoComplete: i === 0 ? 'one-time-code' : 'off',
    onChange: e => setDigit(i, e.target.value),
    onKeyDown: e => onKey(i, e),
    onFocus: e => e.target.select()
  }))), busy && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'center',
      marginTop: 16
    }
  }, /*#__PURE__*/React.createElement(Loader3D, {
    size: 40,
    label: "V\xE9rification du code\u2026"
  })), err && /*#__PURE__*/React.createElement("div", {
    className: "shake",
    style: {
      background: 'rgba(239,68,68,.12)',
      border: '1px solid rgba(239,68,68,.35)',
      color: '#fca5a5',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13,
      textAlign: 'center'
    }
  }, err), info && /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(16,185,129,.1)',
      border: '1px solid rgba(16,185,129,.3)',
      color: '#6ee7b7',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13,
      textAlign: 'center'
    }
  }, info), /*#__PURE__*/React.createElement("button", {
    className: "btn ok",
    type: "submit",
    disabled: busy || code.length !== 6,
    style: {
      width: '100%',
      marginTop: 16
    }
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-check"
  }), "Valider"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    onClick: () => {
      setStep('creds');
      setErr('');
      setInfo('');
      setDigits(['', '', '', '', '', '']);
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-arrow-left"
  }), "Retour"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    onClick: resend,
    disabled: cooldown > 0
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-rotate-right"
  }), cooldown > 0 ? `Renvoyer (${cooldown}s)` : 'Renvoyer le code'))))), /*#__PURE__*/React.createElement("p", {
    style: {
      textAlign: 'center',
      color: 'var(--dim)',
      fontSize: 11.5,
      marginTop: 16
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-lock",
    style: {
      marginRight: 6
    }
  }), "Connexion s\xE9curis\xE9e \xB7 session httpOnly \xB7 validation par code \xE0 usage unique"))));
}

/* ══════════════ ANALYSE ══════════════ */

function Analyzer({
  onDone
}) {
  const [files, setFiles] = useState([]);
  const [autoTf, setAutoTf] = useState(true);
  const [tfs, setTfs] = useState('M5, M30, H1');
  const [pair, setPair] = useState('XAUUSD');
  const [notes, setNotes] = useState('');
  const [maxStrat, setMaxStrat] = useState(3);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState(0);
  const [hot, setHot] = useState(false);
  const [err, setErr] = useState('');
  const [phase, setPhase] = useState('');
  const [previews, setPreviews] = useState([]);
  const active = useRef(null);
  useEffect(() => {
    const urls = files.map(file => URL.createObjectURL(file));
    setPreviews(urls);
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, [files]);
  useEffect(() => () => active.current?.abort(), []);
  const add = fl => {
    const arr = Array.from(fl).filter(f => f.type.startsWith('image/'));
    setFiles(prev => [...prev, ...arr].slice(0, 4));
  };
  const run = async () => {
    if (active.current) return;
    if (!files.length) {
      setErr('Ajoutez au moins une capture.');
      return;
    }
    const units = autoTf ? ['AUTO'] : tfs.split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
    if (!autoTf && (units.length !== files.length || units.some(x => !['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'H8', 'D1'].includes(x)))) {
      setErr('Indiquez une unité de temps valide par capture.');
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setErr('');
    setPhase('Analyse envoyée au serveur (auto-détection TF + données live)');
    const fd = new FormData();
    files.forEach(f => fd.append('charts', f));
    fd.append('pair', pair);
    fd.append('timeframes', units.join(', '));
    fd.append('autoDetect', autoTf ? 'true' : 'false');
    fd.append('notes', notes);
    fd.append('maxStrategies', String(maxStrat));
    try {
      const d = await lireJsonApi(await api('/analyze', {
        method: 'POST',
        body: fd,
        signal: controller.signal
      }), 'Analyse');
      if (!d.success) throw Error('Analyse non confirmée');
      onDone(d);
    } catch (e) {
      if (!controller.signal.aborted) setErr(e.message);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
        setPhase('');
      }
    }
  };
  return /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement(SpotlightCard, {
    className: "panel",
    spotlightColor: "rgba(255,130,76,.13)"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '22px 22px 24px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 10,
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 18,
      fontWeight: 800,
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-images",
    style: {
      color: '#60a5fa'
    }
  }), "Analyse multi-timeframe"), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(37,99,235,.14)',
      color: '#8fb4ff'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-layer-group"
  }), "jusqu'\xE0 4 captures")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 14,
      gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))'
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    htmlFor: "analysis-pair",
    style: {
      marginTop: 0
    }
  }, "Instrument"), /*#__PURE__*/React.createElement("input", {
    id: "analysis-pair",
    className: "fld",
    value: pair,
    onChange: e => setPair(e.target.value.toUpperCase())
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    style: {
      marginTop: 0
    }
  }, "Timeframes"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Mode de d\xE9tection timeframe",
    value: autoTf ? 'auto' : 'manual',
    onChange: e => setAutoTf(e.target.value === 'auto')
  }, /*#__PURE__*/React.createElement("option", {
    value: "auto"
  }, "Auto-d\xE9tection (recommand\xE9)"), /*#__PURE__*/React.createElement("option", {
    value: "manual"
  }, "Saisie manuelle")), !autoTf && /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      marginTop: 6
    },
    value: tfs,
    onChange: e => setTfs(e.target.value),
    "aria-label": "Une unit\xE9 par capture, dans le m\xEAme ordre",
    placeholder: "M5, M30, H1"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    style: {
      marginTop: 0
    }
  }, "Strat\xE9gies \xE0 combiner"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Nombre maximum de strat\xE9gies analys\xE9es",
    value: maxStrat,
    onChange: e => setMaxStrat(e.target.value)
  }, [2, 3, 4].map(n => /*#__PURE__*/React.createElement("option", {
    key: n,
    value: n
  }, n))))), /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    htmlFor: "analysis-notes"
  }, "Contexte du trader (optionnel)"), /*#__PURE__*/React.createElement("textarea", {
    id: "analysis-notes",
    className: "fld",
    rows: "2",
    value: notes,
    onChange: e => setNotes(e.target.value),
    placeholder: "Ex : scalp London sur XAUUSD, biais H1 haussier\u2026"
  }), /*#__PURE__*/React.createElement("div", {
    className: `drop ${hot ? 'hot' : ''}`,
    style: {
      marginTop: 16
    },
    role: "button",
    tabIndex: 0,
    "aria-label": "Ajouter des captures de graphique",
    onKeyDown: e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        document.getElementById('f-charts').click();
      }
    },
    onClick: () => document.getElementById('f-charts').click(),
    onDragOver: e => {
      e.preventDefault();
      setHot(true);
    },
    onDragLeave: () => setHot(false),
    onDrop: e => {
      e.preventDefault();
      setHot(false);
      add(e.dataTransfer.files);
    }
  }, /*#__PURE__*/React.createElement("input", {
    id: "f-charts",
    type: "file",
    accept: "image/*",
    multiple: true,
    style: {
      display: 'none'
    },
    onChange: e => {
      add(e.target.files);
      e.target.value = '';
    }
  }), /*#__PURE__*/React.createElement("div", {
    className: "floaty",
    style: {
      display: 'inline-flex',
      width: 52,
      height: 52,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(37,99,235,.12)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-cloud-arrow-up",
    style: {
      fontSize: 22,
      color: '#60a5fa'
    }
  })), /*#__PURE__*/React.createElement("p", {
    style: {
      color: 'var(--muted)',
      marginTop: 10,
      fontSize: 13.5,
      fontWeight: 600
    }
  }, "D\xE9posez vos captures de graphiques ici"), /*#__PURE__*/React.createElement("p", {
    style: {
      color: 'var(--dim)',
      fontSize: 11.5,
      marginTop: 4
    }
  }, "ou cliquez \xB7 PNG / JPG \xB7 ", files.length, "/4 captures")), files.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 12,
      gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))',
      marginTop: 14
    }
  }, files.map((f, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    className: "thumb"
  }, /*#__PURE__*/React.createElement("img", {
    src: previews[i],
    alt: f.name
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      position: 'absolute',
      top: 6,
      left: 6,
      background: 'rgba(7,10,17,.82)',
      border: '1px solid var(--border)',
      borderRadius: 8,
      padding: '2px 8px',
      fontSize: 10.5,
      fontWeight: 700,
      color: '#8fb4ff'
    }
  }, autoTf ? `AUTO #${i + 1}` : (tfs.split(',')[i] || `#${i + 1}`).trim()), /*#__PURE__*/React.createElement("button", {
    type: "button",
    "aria-label": 'Retirer la capture ' + (i + 1),
    onClick: () => setFiles(files.filter((_, j) => j !== i)),
    style: {
      position: 'absolute',
      top: 6,
      right: 6,
      width: 24,
      height: 24,
      borderRadius: 8,
      border: '1px solid rgba(239,68,68,.4)',
      background: 'rgba(7,10,17,.82)',
      color: '#f87171',
      cursor: 'pointer',
      fontSize: 11
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-times"
  }))))), busy && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "pro-indeterminate",
    role: "progressbar",
    "aria-label": "Analyse en cours"
  }, /*#__PURE__*/React.createElement("i", null)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      marginTop: 10,
      color: 'var(--muted)',
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement(Spinner, {
    size: 15,
    color: "#60a5fa"
  }), /*#__PURE__*/React.createElement("span", null, phase), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    style: {
      marginLeft: 'auto'
    },
    onClick: () => active.current?.abort()
  }, "Annuler l'attente"))), err && /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(239,68,68,.12)',
      border: '1px solid rgba(239,68,68,.35)',
      color: '#fca5a5',
      padding: 11,
      borderRadius: 11,
      marginTop: 12,
      fontSize: 13
    }
  }, err), /*#__PURE__*/React.createElement("button", {
    className: "btn ok",
    style: {
      width: '100%',
      marginTop: 16,
      padding: '13px'
    },
    onClick: run,
    disabled: busy || !files.length
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bolt"
  }), busy ? 'Analyse en cours…' : "Lancer l'analyse"))));
}

/* ══════════════ RÉSULTAT ══════════════ */

function Result({
  result,
  onToJournal
}) {
  const [open, setOpen] = useState(true);
  const {
    analysis,
    recommendations: rec
  } = result;
  const cmp = analysis?.comparison;
  const mkt = analysis?.marketSnapshot;
  const fund = analysis?.fundamental;

  // On ne devine jamais un prix : le plan est textuel (zone/déclencheur).
  // On reporte paire, sens, stratégies et le plan en notes ; le trader saisit
  // ses vrais niveaux dans le journal.
  const toJournal = () => onToJournal && onToJournal({
    pair: analysis.pair,
    direction: rec.action === 'SELL' ? 'SELL' : 'BUY',
    strategyIds: (rec.strategiesUsed || []).map(s => s.id).filter(Boolean),
    originAnalysisId: analysis.analysisId || null,
    notes: [`Plan ${rec.action} (${rec.confidence})`, rec.reason, rec.entry && rec.entry.zone ? `Zone : ${rec.entry.zone}` : null, rec.entry && rec.entry.trigger ? `Déclencheur : ${rec.entry.trigger}` : null].filter(Boolean).join('\n')
  });
  const KV = ({
    k,
    v
  }) => /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 12,
      padding: '6px 0',
      borderBottom: '1px solid rgba(27,36,51,.55)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)',
      fontSize: 12.5
    }
  }, k), /*#__PURE__*/React.createElement("span", {
    style: {
      fontWeight: 600,
      fontSize: 13,
      textAlign: 'right'
    }
  }, v || '—'));
  return /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 18
    }
  }, /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement(SpotlightCard, {
    className: "panel",
    spotlightColor: "rgba(16,185,129,.18)"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '22px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 19,
      fontWeight: 800,
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-crosshairs",
    style: {
      color: '#34d399'
    }
  }), "Plan d'action \u2014 ", analysis.pair), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement(ActionBadge, {
    action: rec.action
  }), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(148,163,184,.12)',
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-gauge-high"
  }), rec.confidence), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(148,163,184,.12)',
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-image"
  }), analysis.imagesAnalyzed), onToJournal && /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    onClick: toJournal,
    title: "Reporter ce plan dans le journal de trades"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-receipt"
  }), "Enregistrer ce trade"))), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 14,
      padding: 15,
      borderRadius: 13,
      background: 'linear-gradient(135deg,rgba(16,185,129,.11),rgba(37,99,235,.07))',
      borderLeft: '3px solid #10b981',
      fontSize: 13.5,
      lineHeight: 1.7
    }
  }, rec.reason, rec.strategiesCombined && rec.strategiesCombined.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 9
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)',
      fontWeight: 600
    }
  }, "COMBINAISON : "), rec.strategiesCombined.map((s, i) => /*#__PURE__*/React.createElement("span", {
    key: i,
    className: "tag"
  }, s))))))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 14,
      gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,290px),1fr))',
      marginTop: 14
    }
  }, [{
    t: 'Entrée',
    ic: 'fa-sign-in-alt',
    c: '#60a5fa',
    rows: [['Zone', rec.entry?.zone], ['Déclencheur', rec.entry?.trigger], ['Timeframe', rec.entry?.timeframe]]
  }, {
    t: 'Stop Loss & Risque',
    ic: 'fa-shield-halved',
    c: '#f87171',
    rows: [['Stop loss', rec.stopLoss?.level], ['Logique', rec.stopLoss?.reason], ['Risque / trade', rec.riskManagement?.riskPerTrade], ['R:R', rec.riskManagement?.rr]]
  }].map((box, idx) => /*#__PURE__*/React.createElement(Reveal, {
    key: box.t,
    delay: 80 + idx * 70
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18,
      height: '100%'
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      fontWeight: 700,
      fontSize: 14,
      marginBottom: 10,
      display: 'flex',
      alignItems: 'center',
      gap: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${box.ic}`,
    style: {
      color: box.c
    }
  }), box.t), box.rows.map(([k, v]) => /*#__PURE__*/React.createElement(KV, {
    key: k,
    k: k,
    v: v
  })))))), rec.takeProfit && rec.takeProfit.length > 0 && /*#__PURE__*/React.createElement(Reveal, {
    delay: 140
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18,
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      fontWeight: 700,
      fontSize: 14,
      marginBottom: 10,
      display: 'flex',
      alignItems: 'center',
      gap: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bullseye",
    style: {
      color: '#34d399'
    }
  }), "Objectifs"), rec.takeProfit.map((tp, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      gap: 12,
      alignItems: 'center',
      padding: '9px 12px',
      borderRadius: 10,
      background: 'rgba(16,185,129,.07)',
      marginBottom: 7,
      border: '1px solid rgba(16,185,129,.18)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(16,185,129,.18)',
      color: '#34d399'
    }
  }, "TP", i + 1), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13.5
    }
  }, tp.level), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)',
      fontSize: 12.5
    }
  }, tp.reason))))), (cmp || mkt || fund) && /*#__PURE__*/React.createElement(Reveal, {
    delay: 160
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18,
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      fontWeight: 700,
      fontSize: 14,
      display: 'flex',
      alignItems: 'center',
      gap: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-scale-balanced",
    style: {
      color: '#60a5fa'
    }
  }), "Comparaison Capture \u2194 Donn\xE9es R\xE9elles \u2194 Fondamental"), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: cmp?.alignment === 'ALIGNED' ? 'rgba(16,185,129,.16)' : cmp?.alignment === 'CONFLICT' ? 'rgba(239,68,68,.16)' : 'rgba(245,158,11,.16)',
      color: cmp?.alignment === 'ALIGNED' ? '#34d399' : cmp?.alignment === 'CONFLICT' ? '#f87171' : '#fbbf24'
    }
  }, cmp?.alignment || 'UNVERIFIED', " \xB7 ", (analysis.timeframes || []).join(', '), analysis.autoDetected ? ' (Auto)' : '')), cmp?.summary && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: 'var(--muted)',
      marginBottom: 10
    }
  }, cmp.summary), mkt?.timeframes?.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 8,
      gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))',
      marginBottom: 10
    }
  }, mkt.timeframes.map((t, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      padding: '10px 12px',
      borderRadius: 10,
      background: 'rgba(15,23,42,.55)',
      border: '1px solid var(--border)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      fontSize: 12,
      fontWeight: 700
    }
  }, /*#__PURE__*/React.createElement("span", null, t.timeframe, " (", t.provider || 'marché', ")"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: t.bias === 'bullish' ? '#34d399' : t.bias === 'bearish' ? '#f87171' : 'var(--muted)'
    }
  }, t.available ? (t.bias || 'neutre').toUpperCase() : 'INDISPONIBLE')), t.available ? /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--muted)',
      marginTop: 4,
      lineHeight: 1.5
    }
  }, "Prix: ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: 'var(--txt)'
    }
  }, t.price), " \xB7 RSI: ", t.rsi14 ?? '—', " \xB7 ATR: ", t.atr14 ?? '—', t.patterns?.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 3,
      color: '#93c5fd'
    }
  }, "Motifs: ", t.patterns.map(p => p.nom).join(', '))) : /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--dim)',
      marginTop: 4
    }
  }, t.reason)))), fund && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: fund.calendarOk ? 'var(--muted)' : '#fca5a5'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-newspaper",
    style: {
      marginRight: 6,
      color: '#fbbf24'
    }
  }), "Calendrier: ", fund.calendarDetail, fund.macroBias ? ` · Macro: ${fund.macroBias}` : ''))), rec.executionPlan && rec.executionPlan.length > 0 && /*#__PURE__*/React.createElement(Reveal, {
    delay: 180
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18,
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      fontWeight: 700,
      fontSize: 14,
      marginBottom: 12,
      display: 'flex',
      alignItems: 'center',
      gap: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-list-ol",
    style: {
      color: '#fbbf24'
    }
  }), "Plan d'ex\xE9cution"), rec.executionPlan.map((s, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      gap: 12,
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      flexShrink: 0,
      width: 28,
      height: 28,
      borderRadius: 9,
      background: 'rgba(245,158,11,.16)',
      border: '1px solid rgba(245,158,11,.35)',
      color: '#fbbf24',
      fontWeight: 800,
      fontSize: 12.5,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center'
    }
  }, s.step), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      paddingBottom: 8,
      borderBottom: '1px solid rgba(27,36,51,.5)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      fontWeight: 700,
      color: '#fbbf24'
    }
  }, s.when), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13.5,
      marginTop: 3,
      lineHeight: 1.6
    }
  }, s.do), s.before && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--muted)',
      marginTop: 3
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-arrow-left",
    style: {
      marginRight: 5
    }
  }), "Avant : ", s.before)))))), rec.nextSteps && rec.nextSteps.length > 0 && /*#__PURE__*/React.createElement(Reveal, {
    delay: 210
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18,
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      fontWeight: 700,
      fontSize: 14,
      marginBottom: 9,
      display: 'flex',
      alignItems: 'center',
      gap: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-forward",
    style: {
      color: '#60a5fa'
    }
  }), "Ensuite"), rec.nextSteps.map((s, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      fontSize: 13.5,
      color: '#c9d4e0',
      padding: '4px 0',
      display: 'flex',
      gap: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-chevron-right",
    style: {
      color: '#2563eb',
      fontSize: 10,
      marginTop: 6
    }
  }), s)))), rec.invalidation && /*#__PURE__*/React.createElement(Reveal, {
    delay: 240
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 14,
      padding: 14,
      borderRadius: 12,
      background: 'rgba(239,68,68,.1)',
      border: '1px solid rgba(239,68,68,.3)'
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13,
      color: '#f87171'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-ban",
    style: {
      marginRight: 7
    }
  }), "Invalidation"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 13,
      color: '#fca5a5',
      marginLeft: 7
    }
  }, rec.invalidation))), /*#__PURE__*/React.createElement(Reveal, {
    delay: 260
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 16
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setOpen(!open)
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas fa-chevron-${open ? 'up' : 'down'}`
  }), open ? 'Masquer' : 'Voir', " l'analyse visuelle d\xE9taill\xE9e"), open && /*#__PURE__*/React.createElement("pre", {
    className: "panel-soft",
    style: {
      marginTop: 11,
      padding: 16,
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      fontSize: 13,
      lineHeight: 1.65,
      color: '#c9d4e0',
      fontFamily: 'ui-monospace,Consolas,monospace',
      maxHeight: 400,
      overflow: 'auto'
    }
  }, analysis.visionAnalysis), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12,
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, rec.candidatesFound, " strat\xE9gie(s) trouv\xE9e(s) \xB7 ", rec.strategiesUsed?.length || 0, " retenue(s) pour la combinaison"))));
}

/* ══════════════ AJOUT DE CONNAISSANCE ══════════════ */

function AddKnowledge({
  refresh
}) {
  const [tab, setTab] = useState('upload');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [manual, setManual] = useState({
    title: '',
    content: '',
    type: 'strategy'
  });
  const [urls, setUrls] = useState('');
  const [sq, setSq] = useState('');
  const [slim, setSlim] = useState(5);
  const [forum, setForum] = useState('babypips');
  const [fkw, setFkw] = useState('');
  // « Je lui explique une strategie, il analyse, rassemble les infos, me la rend
  //  et la sauvegarde. »
  const [decrire, setDecrire] = useState('');
  const [fiche, setFiche] = useState(null);
  const [decrireBusy, setDecrireBusy] = useState(false);
  const [decrireErr, setDecrireErr] = useState('');
  const [decrireProgress, setDecrireProgress] = useState('');
  const post = async (path, body, isForm) => {
    setBusy(true);
    setRes(null);
    try {
      const r = await api(path, {
        method: 'POST',
        headers: isForm ? {} : {
          'Content-Type': 'application/json'
        },
        body: isForm ? body : JSON.stringify(body)
      });
      const d = await r.json();
      setRes({
        ok: d.success !== false,
        data: d
      });
      if (d.success) refresh();
    } catch (e) {
      setRes({
        ok: false,
        data: {
          error: e.message
        }
      });
    } finally {
      setBusy(false);
    }
  };

  /** Prévisualise ou inscrit la stratégie au suivi. */
  const analyserDescription = async enregistrer => {
    setDecrireBusy(true);
    setDecrireProgress('En file d’analyse…');
    setDecrireErr('');
    setFiche(null);
    try {
      const r = await api('/strategies/decrire', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          texte: decrire,
          asynchrone: true,
          enregistrer: enregistrer === true
        })
      });
      let d = await lireJsonApi(r, 'Analyse de strategie');
      if (d.jobId) {
        const id = d.jobId;
        let erreursReseau = 0;
        for (;;) {
          await new Promise(resolve => setTimeout(resolve, 2500));
          let response;
          try {
            response = await api('/strategies/decrire/jobs/' + encodeURIComponent(id), {
              cache: 'no-store'
            });
            if (response.status >= 500) throw new Error('Serveur temporairement indisponible');
            erreursReseau = 0;
          } catch (e) {
            if (++erreursReseau >= 24) throw new Error('Connexion interrompue. L’analyse peut continuer sur le serveur ; vérifie la bibliothèque avant de réessayer.');
            continue;
          }
          const etat = await lireJsonApi(response, 'Suivi de l’analyse');
          setDecrireProgress('Analyse : ' + etat.done + '/' + etat.total + ' section(s) validée(s)');
          if (etat.status === 'failed') throw new Error(etat.erreur || 'Analyse non terminée.');
          if (etat.status === 'completed') {
            d = etat.resultat;
            break;
          }
          if (!['queued', 'running'].includes(etat.status)) throw new Error('État d’analyse inattendu.');
        }
      }
      if (!d.strategy || !d.moteur) throw new Error('Analyse reçue sans fiche complète. Vérifie la bibliothèque avant de réessayer.');
      setFiche(d);
      if (d.enregistree === true) refresh();
    } catch (e) {
      setDecrireErr(e.message);
    } finally {
      setDecrireBusy(false);
    }
  };
  const METHODS = [{
    id: 'decrire',
    label: 'Décrire',
    icon: 'fa-wand-magic-sparkles'
  }, {
    id: 'upload',
    label: 'Documents',
    icon: 'fa-file-arrow-up'
  }, {
    id: 'manual',
    label: 'Manuel',
    icon: 'fa-pen'
  }, {
    id: 'url',
    label: 'Depuis URL',
    icon: 'fa-link'
  }, {
    id: 'search',
    label: 'Recherche web',
    icon: 'fa-magnifying-glass'
  }, {
    id: 'forum',
    label: 'Forums',
    icon: 'fa-comments'
  }];
  const summary = (() => {
    if (!res) return null;
    const d = res.data;
    if (d.saved) {
      const base = `${d.saved.length} stratégie(s) sauvegardée(s) · ${d.found?.length || 0} résultat(s) trouvé(s)`;
      return d.saved.length === 0 && d.message ? `${base} — ${d.message}` : base;
    }
    if (d.results) return d.results.map(r => `${r.success ? '✓' : '✗'} ${r.url || r.strategy?.title}`).join(' · ');
    if (d.strategy) return `Ajouté : ${d.strategy.title}`;
    return 'Terminé';
  })();
  return /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement(SpotlightCard, {
    className: "panel",
    spotlightColor: "rgba(124,58,237,.2)"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '22px'
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 18,
      fontWeight: 800,
      marginBottom: 14,
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-brain",
    style: {
      color: 'var(--accent2)'
    }
  }), "Ajouter \xE0 la base de connaissance"), /*#__PURE__*/React.createElement(WorkspaceTabs, {
    label: "Mode d\u2019ajout",
    value: tab,
    onChange: id => {
      setTab(id);
      setRes(null);
    },
    items: METHODS.map(m => [m.id, m.label, m.icon])
  }), tab === 'decrire' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: 'var(--muted)',
      marginBottom: 10
    }
  }, "Explique ta strat\xE9gie avec tes mots ou choisis un mod\xE8le ci-dessous. Le moteur l'analyse, en extrait les r\xE8gles, les march\xE9s, l\u2019invalidation et les objectifs que tu as indiqu\xE9s. Les hypoth\xE8ses issues de la recherche restent s\xE9par\xE9es. Enregistre pour inscrire la strat\xE9gie au suivi. Si une r\xE8gle manque, elle reste \xE0 v\xE9rifier avant toute \xE9valuation. L\u2019enregistrement ne valide pas la publication des signaux."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 6,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      fontWeight: 700,
      color: '#94a3b8',
      alignSelf: 'center',
      marginRight: 4
    }
  }, "Mod\xE8les universels :"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn sm ghost",
    style: {
      fontSize: 11,
      padding: '3px 8px',
      color: '#38bdf8',
      borderColor: 'rgba(56,189,248,.3)'
    },
    onClick: () => setDecrire("Stratégie Scalping Volatility Deriv en M1/M5. J'attends un épuisement de volatilité et une mèche de balayage sur le dernier swing high ou low. Clôture avec reprise de force dans le sens opposé. Entrée immédiate avec Stop Loss protégé derrière la mèche. Objectif 1 au Point of Control (POC), Objectif 2 sur la borne opposée de la Value Area.")
  }, "\u26A1 Deriv Synth\xE9tiques (R_75 / Boom / Crash)"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn sm ghost",
    style: {
      fontSize: 11,
      padding: '3px 8px',
      color: '#fbbf24',
      borderColor: 'rgba(251,191,36,.3)'
    },
    onClick: () => setDecrire("Stratégie Breakout & Confluence Or (XAUUSD) en M15. Je trade exclusivement les sessions de Londres et New York. J'attends une cassure franche de la structure de séance avec confirmation du volume et du delta acheteur/vendeur. Invalidation sous la bougie d'impulsion, TP1 à 1:2 R:R et TP2 en extension.")
  }, "\uD83C\uDFC6 Or Spot (XAUUSD)"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn sm ghost",
    style: {
      fontSize: 11,
      padding: '3px 8px',
      color: '#34d399',
      borderColor: 'rgba(52,211,153,.3)'
    },
    onClick: () => setDecrire("Stratégie Suivi de Tendance Forex Majeur (EURUSD/GBPUSD) en H1/M15. Alignement de tendance sur les unités supérieures H4. Entrée sur repli en zone d'équilibre (Discount pour achat, Premium pour vente) avec confirmation de divergence RSI. Sortie 50% à 1:2 R:R et passage du stop à Break-Even.")
  }, "\uD83C\uDF10 Forex Majeur")), /*#__PURE__*/React.createElement("textarea", {
    className: "fld",
    rows: "8",
    value: decrire,
    onChange: e => setDecrire(e.target.value),
    placeholder: "Ex. Je scalpe les indices synth\xE9tiques en 1 minute. J'attends que le prix balaie un plus bas \xE9vident puis revienne vite au-dessus. L\xE0 je regarde si la bougie de retour laisse un FVG ou un order block : quand le prix revient tester cette zone et rejette, j'ach\xE8te. Stop sous le plus bas du balayage, objectif sur l'\xE9quilibre du range. Je ne trade pas la session asiatique."
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 12,
      alignItems: 'center',
      marginTop: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn",
    type: "button",
    disabled: decrireBusy || decrire.trim().length < 30,
    onClick: () => analyserDescription(true)
  }, decrireBusy ? /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-spinner fa-spin"
  }), " ", decrireProgress || 'Analyse en profondeur…') : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-wand-magic-sparkles"
  }), " Analyser et enregistrer pour le suivi")), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    type: "button",
    disabled: decrireBusy || decrire.trim().length < 30,
    onClick: () => analyserDescription(false)
  }, "Pr\xE9visualiser sans enregistrer"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--dim)'
    }
  }, decrire.trim().length, " caract\xE8re(s)", decrire.trim().length < 30 ? ' — 30 minimum' : '')), decrireErr && /*#__PURE__*/React.createElement("p", {
    style: {
      color: '#f87171',
      fontSize: 12.5,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-exclamation",
    style: {
      marginRight: 6
    }
  }), decrireErr), fiche && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      marginTop: 14,
      padding: '14px 16px',
      borderColor: 'rgba(16,185,129,.35)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
      marginBottom: 9
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 14
    }
  }, fiche.strategy.title), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(245,158,11,.14)',
      color: '#fbbf24'
    }
  }, fiche.fiche?.extractionMode === 'sections_source_non_compilees' ? fiche.enregistree === true ? 'Source enregistrée · règles non compilées' : 'Source prévisualisée · règles non compilées' : fiche.enregistree === true ? 'Stratégie enregistrée · inscrite au suivi' : 'Aperçu · pas dans la bibliothèque'), fiche.moteur.style && /*#__PURE__*/React.createElement("span", {
    className: "tag"
  }, fiche.moteur.style), (fiche.moteur.timeframes || []).map(t => /*#__PURE__*/React.createElement("span", {
    key: t,
    className: "tag"
  }, t))), fiche.fiche && fiche.fiche.resume && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: 'var(--muted)',
      margin: '0 0 11px'
    }
  }, fiche.fiche.resume), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 7,
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#93c5fd'
    }
  }, "R\xE8gles retenues : "), (fiche.moteur.regles || []).join(' + ') || 'aucune règle native'), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#93c5fd'
    }
  }, "Alignement : "), (fiche.moteur.timeframes || []).join(' + ') || 'non précisé', (fiche.moteur.timeframes || []).length && fiche.moteur.seuilAlignes ? ` · au moins ${fiche.moteur.seuilAlignes} d'accord` : ''), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#93c5fd'
    }
  }, "Risque : "), fiche.fiche?.invalidation || fiche.fiche?.objectif ? 'Vérifier les règles indiquées ci-dessous.' : 'Stop et objectifs non précisés.'), fiche.fiche && fiche.fiche.entree && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#93c5fd'
    }
  }, "Entr\xE9e : "), fiche.fiche.entree), fiche.fiche && fiche.fiche.invalidation && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#93c5fd'
    }
  }, "Invalidation : "), fiche.fiche.invalidation), fiche.fiche && fiche.fiche.objectif && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#93c5fd'
    }
  }, "Objectif : "), fiche.fiche.objectif), fiche.fiche && fiche.fiche.contexte && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#93c5fd'
    }
  }, "\xC0 \xE9viter : "), fiche.fiche.contexte), (fiche.strategy.structured && fiche.strategy.structured.concepts || []).length > 0 && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#93c5fd'
    }
  }, "Concepts : "), fiche.strategy.structured.concepts.join(', '))), (fiche.fiches || [fiche]).map((r, i) => /*#__PURE__*/React.createElement("div", {
    key: r.strategy.id || i,
    style: {
      marginTop: 12,
      borderTop: '1px solid var(--border)',
      paddingTop: 10,
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("b", null, i + 1, ". ", r.strategy.title, " \u2014 ", r.strategy.knowledgeReview?.statut === 'a_verifier' ? 'À vérifier (inactive)' : r.strategy.actif === false ? 'Inactive' : 'Validée et activée'), r.strategy.knowledgeReview?.blocages?.map((b, j) => /*#__PURE__*/React.createElement("div", {
    key: j,
    style: {
      color: '#fbbf24',
      marginTop: 4
    }
  }, b)), r.strategy.knowledgeReview?.avertissements?.map((a, j) => /*#__PURE__*/React.createElement("div", {
    key: 'av' + j,
    style: {
      color: 'var(--dim)',
      marginTop: 2
    }
  }, a)), r.fiche?.marches?.length > 0 && /*#__PURE__*/React.createElement("div", null, "March\xE9s d\xE9clar\xE9s : ", r.fiche.marches.join(', ')), r.fiche?.objectifs?.map((o, j) => /*#__PURE__*/React.createElement("div", {
    key: 'tp' + j
  }, "Objectif ", j + 1, " : ", o)), r.fiche?.risques?.map((o, j) => /*#__PURE__*/React.createElement("div", {
    key: 'risk' + j
  }, "Risque : ", o)), r.fiche?.preuves?.map((p, j) => /*#__PURE__*/React.createElement("div", {
    key: 'p' + j,
    style: {
      marginTop: 4
    }
  }, p.condition, " \u2014 \xAB ", p.extrait, " \xBB")), r.strategy.researchPlan && /*#__PURE__*/React.createElement("section", {
    style: {
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("b", null, "Recherche et hypoth\xE8ses de test"), /*#__PURE__*/React.createElement("p", null, r.fiche?.notesRecherche), r.strategy.researchPlan.sources?.map(source => /*#__PURE__*/React.createElement("div", {
    key: source.url
  }, /*#__PURE__*/React.createElement("a", {
    href: source.url,
    target: "_blank",
    rel: "noopener noreferrer"
  }, source.titre))), r.strategy.researchPlan.configTest?.unite && /*#__PURE__*/React.createElement("p", null, "Premi\xE8re unit\xE9 \xE0 tester : ", /*#__PURE__*/React.createElement("b", null, r.strategy.researchPlan.configTest.unite), " \xB7 ", r.strategy.researchPlan.configTest.confirmation, ".")))), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 11.5,
      color: 'var(--dim)',
      marginTop: 11
    }
  }, fiche.enregistree === true ? 'La fiche est dans la bibliothèque. L’évaluation sur le Radar dépend de ses règles et du marché ; les alertes exigent une version validée.' : 'Aucune fiche ajoutée à ta bibliothèque. Aucune alerte envoyée.'))), tab === 'upload' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: 'var(--muted)',
      marginBottom: 12
    }
  }, "PDF, DOCX, TXT ou MD \u2014 plusieurs fichiers \xE0 la fois. Le texte est extrait puis index\xE9."), /*#__PURE__*/React.createElement("div", {
    className: "drop",
    onClick: () => document.getElementById('f-docs').click()
  }, /*#__PURE__*/React.createElement("input", {
    id: "f-docs",
    type: "file",
    multiple: true,
    accept: ".pdf,.docx,.txt,.md",
    style: {
      display: 'none'
    },
    onChange: e => {
      const fd = new FormData();
      Array.from(e.target.files).forEach(f => fd.append('documents', f));
      post('/upload-strategies', fd, true);
    }
  }), /*#__PURE__*/React.createElement("i", {
    className: "fas fa-file-arrow-up",
    style: {
      fontSize: 26,
      color: '#60a5fa'
    }
  }), /*#__PURE__*/React.createElement("p", {
    style: {
      color: 'var(--muted)',
      marginTop: 9,
      fontSize: 13.5,
      fontWeight: 600
    }
  }, "Cliquez pour choisir des fichiers"))), tab === 'manual' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    style: {
      marginTop: 0
    }
  }, "Titre"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: manual.title,
    onChange: e => setManual({
      ...manual,
      title: e.target.value
    })
  }), /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Contenu (r\xE8gles, conditions, gestion du risque)"), /*#__PURE__*/React.createElement("textarea", {
    className: "fld",
    rows: "8",
    value: manual.content,
    onChange: e => setManual({
      ...manual,
      content: e.target.value
    })
  }), /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Type"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Type de plan manuel",
    value: manual.type,
    onChange: e => setManual({
      ...manual,
      type: e.target.value
    })
  }, /*#__PURE__*/React.createElement("option", {
    value: "strategy"
  }, "Strat\xE9gie"), /*#__PURE__*/React.createElement("option", {
    value: "concept"
  }, "Concept"), /*#__PURE__*/React.createElement("option", {
    value: "pattern"
  }, "Pattern"), /*#__PURE__*/React.createElement("option", {
    value: "money-management"
  }, "Gestion du risque")), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    style: {
      marginTop: 14
    },
    disabled: busy,
    onClick: () => post('/knowledge', manual)
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plus"
  }), "Ajouter")), tab === 'url' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: 'var(--muted)',
      marginBottom: 12
    }
  }, "L'IA lit la page, en extrait les strat\xE9gies et les structure (entr\xE9e, SL, TP, timeframes, conditions)."), /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    style: {
      marginTop: 0
    }
  }, "URLs (une par ligne)"), /*#__PURE__*/React.createElement("textarea", {
    className: "fld",
    rows: "5",
    value: urls,
    onChange: e => setUrls(e.target.value),
    placeholder: "https://www.babypips.com/learn/forex/\u2026"
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    style: {
      marginTop: 14
    },
    disabled: busy,
    onClick: () => post('/scrape-strategies', {
      urls: urls.split('\n').map(u => u.trim()).filter(Boolean)
    })
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-download"
  }), "Importer & structurer")), tab === 'search' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      color: 'var(--muted)',
      marginBottom: 12
    }
  }, "Recherche web autonome, scraping des meilleurs r\xE9sultats et sauvegarde automatique."), /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    style: {
      marginTop: 0
    }
  }, "Requ\xEAte"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: sq,
    onChange: e => setSq(e.target.value),
    placeholder: "ex : order block strategy XAUUSD scalping"
  }), /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Pages \xE0 sauvegarder (max 5)"), /*#__PURE__*/React.createElement("select", {
    id: "search-limit",
    name: "searchLimit",
    className: "fld",
    "aria-label": "Nombre de pages \xE0 sauvegarder",
    value: slim,
    onChange: e => setSlim(e.target.value)
  }, [1, 2, 3, 5].map(n => /*#__PURE__*/React.createElement("option", {
    key: n,
    value: n
  }, n))), /*#__PURE__*/React.createElement("button", {
    className: "btn ok",
    style: {
      marginTop: 14,
      width: '100%'
    },
    disabled: busy || !sq,
    onClick: () => post('/search-and-save', {
      query: sq,
      limit: Number(slim),
      autoSave: true
    })
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-magnifying-glass"
  }), "Chercher & sauvegarder")), tab === 'forum' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("label", {
    className: "lbl",
    style: {
      marginTop: 0
    }
  }, "Source"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Forum de la source",
    value: forum,
    onChange: e => setForum(e.target.value)
  }, /*#__PURE__*/React.createElement("option", {
    value: "babypips"
  }, "BabyPips"), /*#__PURE__*/React.createElement("option", {
    value: "forexfactory"
  }, "ForexFactory"), /*#__PURE__*/React.createElement("option", {
    value: "tradingview"
  }, "TradingView"), /*#__PURE__*/React.createElement("option", {
    value: "reddit"
  }, "Reddit r/Forex"), /*#__PURE__*/React.createElement("option", {
    value: "investopedia"
  }, "Investopedia")), /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Mots-cl\xE9s (optionnel)"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: fkw,
    onChange: e => setFkw(e.target.value),
    placeholder: "ex : liquidity sweep"
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    style: {
      marginTop: 14
    },
    disabled: busy,
    onClick: () => post('/scrape-forums', {
      forum,
      keywords: fkw,
      limit: 5
    })
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-comments"
  }), "Miner depuis ", forum)), busy && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 18,
      display: 'flex',
      alignItems: 'center',
      gap: 12
    }
  }, LatticeLoader ? /*#__PURE__*/React.createElement(LatticeLoader, {
    label: "Traitement",
    status: "working",
    color: "var(--accent2)",
    fontSize: 12
  }) : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement(Spinner, {
    size: 18,
    color: "var(--accent2)"
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)',
      fontSize: 13
    }
  }, "Traitement\u2026"))), res && !busy && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 16,
      padding: 13,
      borderRadius: 11,
      fontSize: 12.5,
      lineHeight: 1.6,
      background: res.ok ? 'rgba(16,185,129,.1)' : 'rgba(239,68,68,.1)',
      border: `1px solid ${res.ok ? 'rgba(16,185,129,.3)' : 'rgba(239,68,68,.3)'}`,
      color: res.ok ? '#6ee7b7' : '#fca5a5'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      marginBottom: 4
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${res.ok ? 'fa-circle-check' : 'fa-circle-exclamation'}`,
    style: {
      marginRight: 7
    }
  }), res.ok ? 'Succès' : 'Échec'), /*#__PURE__*/React.createElement("div", null, res.data.error || summary)))));
}

/* ══════════════ STRATÉGIES ══════════════ */

function Strategies({
  strategies,
  onDelete,
  onSaved,
  onAdd
}) {
  const [q, setQ] = useState('');
  const [remote, setRemote] = useState(null); // résultats du moteur plein-texte
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [sortMode, setSortMode] = useState('relevance');
  const [page, setPage] = useState(1);
  // Édition en place : on modifie une stratégie sans quitter la liste.
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    title: '',
    content: '',
    type: 'strategy'
  });
  // Fonctionnement de la stratégie : règles, style, unités de temps, seuils et
  // réglages de calcul. C'est ce qui décide COMMENT elle analyse le marché.
  const [moteur, setMoteur] = useState(null);
  const [completingAll, setCompletingAll] = useState(false);
  const [completeMsg, setCompleteMsg] = useState('');
  const completerContratsIA = async () => {
    setCompletingAll(true);
    setCompleteMsg('');
    try {
      const r = await api('/strategies/complete-all', {
        method: 'POST'
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) throw new Error(d.error || 'Complétion impossible');
      setCompleteMsg(`${d.researchReviewedCount || 0} fiche(s) examinée(s), ${d.hypothesesCount || 0} avec des propositions sourcées enregistrées. ${d.remainingCount ? d.remainingCount + ' fiche(s) à réexaminer. ' : ''}Aucune stratégie qualifiée par cette recherche.`);
      if (onSaved) await onSaved();
      setRafraichirProfils(n => n + 1);
    } catch (e) {
      setCompleteMsg(e.message || 'Complétion impossible');
    } finally {
      setCompletingAll(false);
    }
  };
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [profilsReels, setProfilsReels] = useState(null);
  const [chargementProfils, setChargementProfils] = useState('loading');
  const [rafraichirProfils, setRafraichirProfils] = useState(0);
  const [etatFiltre, setEtatFiltre] = useState('all');
  useEffect(() => {
    let alive = true;
    setProfilsReels(null);
    setChargementProfils('loading');
    api('/strategies/profiles').then(async r => {
      const d = await r.json();
      if (!r.ok || !d.success || !Array.isArray(d.profils)) throw Error('Profils indisponibles');
      if (alive) {
        setProfilsReels(new Map(d.profils.map(p => [p.id, p])));
        setChargementProfils('ready');
      }
    }).catch(() => {
      if (alive) setChargementProfils('error');
    });
    return () => {
      alive = false;
    };
  }, [strategies, rafraichirProfils]);
  const readiness = s => {
    const p = profilsReels?.get(s.id);
    if (s.type && s.type !== 'strategy' || p?.executabilite === 'documentation') return 'documentation';
    if (p?.etatBibliotheque === 'active_a_verifier') return 'incomplete';
    if (p?.actif === false || p?.executabilite === 'inactive' || !p && s.actif === false) return 'inactive';
    if (p?.executabilite === 'executable') return p.version != null && String(p.version).trim() ? 'executable' : 'unversioned';
    return p?.executabilite === 'incomplete' ? 'incomplete' : 'unknown';
  };
  const labels = {
    all: 'Toutes',
    executable: 'Contrat exécutable',
    unversioned: 'Règles sans version indiquée',
    incomplete: 'À compléter',
    inactive: 'Désactivée',
    documentation: 'Documentation',
    unknown: 'État indisponible'
  };
  const readinessPanel = s => {
    const p = profilsReels?.get(s.id);
    const statut = readiness(s);
    const technique = {
      executable: 'Le moteur sait lire ces règles. Cela ne veut pas dire qu’un signal est validé.',
      unversioned: 'Les règles sont lisibles, mais la fiche n’indique aucune version. Quant Lab peut, si la fiche est admissible, tester une copie figée non publiée.',
      incomplete: 'Le moteur ne peut pas appliquer la fiche telle quelle. Corrige les points ci-dessous.',
      inactive: 'Le moteur n’utilise pas cette fiche. Elle ne produit ni signal ni alerte.',
      documentation: 'Cette fiche sert de référence. Elle n’est pas une stratégie exécutable.',
      unknown: chargementProfils === 'loading' ? 'Vérification du profil en cours…' : 'Le profil n’a pas été obtenu. Aucune décision sur son état.'
    };
    const manquants = (Array.isArray(p?.manquants) && p.manquants.length ? p.manquants : p?.motif ? [p.motif] : []).filter(x => typeof x === 'string' && x.trim() && x.trim().toLowerCase() !== 'stratégie désactivée');
    const version = p?.version != null && String(p.version).trim() ? String(p.version) : null;
    const versionLabel = version ? 'Version : ' + version : p ? 'Version : non indiquée' : 'Version : non lue';
    const usage = statut === 'documentation' ? 'Référence uniquement' : p?.etatBibliotheque === 'active_a_verifier' ? 'Active dans la bibliothèque · signaux bloqués tant que la fiche n’est pas validée' : p?.actif === false || statut === 'inactive' ? 'Désactivée' : p?.actif === true ? 'Autorisée par la fiche, soumise aux règles du moteur' : 'Non confirmé';
    const completion = s.researchPlan?.verificationContrat ? s.researchPlan?.completion : null;
    const knownFields = {
      marche: 'Marché',
      unites: 'Unités',
      entree: 'Entrée',
      invalidation: 'Invalidation',
      objectifs: 'Objectifs'
    };
    return React.createElement('div', {
      className: 'strategy-readiness'
    }, React.createElement('div', {
      className: 'strategy-readiness-heading'
    }, React.createElement('span', {
      className: 'strategy-state',
      'data-state': statut === 'unversioned' ? 'incomplete' : statut
    }, labels[statut]), statut !== 'documentation' && React.createElement('span', {
      className: 'strategy-version'
    }, versionLabel)), React.createElement('div', {
      className: 'strategy-meta'
    }, 'Utilisation : ' + usage), React.createElement('div', {
      className: 'strategy-meta'
    }, technique[statut]), manquants.length > 0 && React.createElement('ul', {
      className: 'strategy-meta',
      'aria-label': 'Points à corriger'
    }, ...manquants.map((x, i) => React.createElement('li', {
      key: i
    }, x))), p?.regles?.length > 0 && React.createElement('div', {
      className: 'strategy-meta'
    }, 'Règles : ' + p.regles.join(' · ')), p?.timeframes?.length > 0 && React.createElement('div', {
      className: 'strategy-meta'
    }, 'Unités : ' + p.timeframes.join(' / ')), p?.obligatoires?.length > 0 && React.createElement('div', {
      className: 'strategy-meta'
    }, 'Obligatoires : ' + p.obligatoires.join(' · ')), p?.marches?.length > 0 && React.createElement('div', {
      className: 'strategy-meta'
    }, 'Marchés : ' + p.marches.join(' · ')), p?.specialistScope && React.createElement('div', {
      className: 'strategy-meta'
    }, 'Marchés dans la description originale : ' + p.specialistScope.instruments + ' (qualification exacte non disponible).'), p?.knowledgeReview?.blocages?.length > 0 && React.createElement('ul', {
      className: 'strategy-meta',
      'aria-label': 'Blocages contrat',
      style: {
        color: '#fbbf24'
      }
    }, ...p.knowledgeReview.blocages.map((b, i) => React.createElement('li', {
      key: i
    }, b))), completion && React.createElement('details', {
      className: 'strategy-meta'
    }, React.createElement('summary', null, completion.hypotheses?.length ? 'Propositions sourcées enregistrées' : 'Recherche enregistrée, aucune proposition exploitable'), React.createElement('p', null, 'Propositions de recherche, ni règles exécutées ni qualification.'), ...(completion.hypotheses || []).map(h => React.createElement('div', {
      key: h.champ
    }, React.createElement('strong', null, (knownFields[h.champ] || h.champ) + ' : '), h.valeur, ' ', typeof h.source?.url === 'string' && /^https?:\/\//i.test(h.source.url) && React.createElement('a', {
      href: h.source.url,
      target: '_blank',
      rel: 'noopener noreferrer'
    }, h.source.titre || 'Source'))), completion.restants?.length > 0 && React.createElement('p', null, 'Reste à préciser : ' + completion.restants.map(x => knownFields[x] || x).join(', '))), statut !== 'documentation' && React.createElement('div', {
      className: 'strategy-evidence'
    }, 'Rentabilité : non démontrée'));
  };
  const readinessToolbar = () => React.createElement('div', {
    className: 'strategy-toolbar'
  }, React.createElement('div', {
    className: 'strategy-filter-heading'
  }, 'État des fiches'), React.createElement('div', {
    className: 'strategy-filter-row'
  }, ...Object.entries(labels).map(([k, label]) => React.createElement('button', {
    key: k,
    type: 'button',
    className: 'strategy-filter' + (etatFiltre === k ? ' selected' : ''),
    'aria-pressed': etatFiltre === k,
    onClick: () => setEtatFiltre(k)
  }, label + ' · ' + (k === 'all' ? strategies.length : strategies.filter(s => readiness(s) === k).length)))), React.createElement('p', null, 'Une fiche exécutable n’est ni un signal validé ni une preuve de rentabilité. Une fiche ou une version ne réactive pas les ordres Deriv.'), React.createElement('div', {
    style: {
      display: 'flex',
      gap: 8,
      alignItems: 'center',
      flexWrap: 'wrap',
      marginTop: 6
    }
  }, React.createElement('button', {
    type: 'button',
    className: 'btn ghost sm',
    disabled: completingAll,
    onClick: completerContratsIA
  }, completingAll ? 'Recherche en cours…' : 'Rechercher les règles manquantes (IA)'), completeMsg && React.createElement('span', {
    role: 'status',
    style: {
      fontSize: 12,
      color: 'var(--ok)'
    }
  }, completeMsg)), chargementProfils === 'loading' && React.createElement('p', {
    role: 'status'
  }, 'Chargement des profils…'), chargementProfils === 'error' && React.createElement('div', {
    role: 'status'
  }, 'Impossible de vérifier les profils. Aucun changement appliqué. ', React.createElement('button', {
    type: 'button',
    className: 'btn ghost sm',
    onClick: () => setRafraichirProfils(n => n + 1)
  }, 'Réessayer')));
  const MOTEUR_VIDE = {
    style: '',
    regles: ['R1', 'R2', 'R3', 'R4'],
    seuilForce: 0.35,
    seuilRegles: 2,
    timeframes: [],
    seuilAlignes: 2,
    swingsWindow: 2,
    toleranceLiquidite: 0.0008,
    impulsion: 3,
    atrStop: 1.5
  };
  const REGLES_INFO = [{
    id: 'R1',
    label: 'Balayage de liquidité'
  }, {
    id: 'R2',
    label: 'Rupture de structure'
  }, {
    id: 'R3',
    label: 'Zone réactive (OB / FVG)'
  }, {
    id: 'R4',
    label: 'Position premium / discount'
  }];
  const TF_INFO = ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '1d'];
  const STYLES_INFO = [{
    id: '',
    label: '— aucun (déduit du texte) —'
  }, {
    id: 'scalping',
    label: 'Scalping (1m / 5m / 15m, stop serré)'
  }, {
    id: 'intraday',
    label: 'Intraday (5m / 15m / 1h)'
  }, {
    id: 'swing',
    label: 'Swing (1h / 4h / 1d, stop large)'
  }];
  const MARCHES_INFO = [{
    id: '*',
    label: 'Tous (*)'
  }, {
    id: 'forex',
    label: 'Forex'
  }, {
    id: 'metaux',
    label: 'Métaux'
  }, {
    id: 'indices',
    label: 'Indices'
  }, {
    id: 'crypto',
    label: 'Crypto'
  }, {
    id: 'energies',
    label: 'Énergies'
  }, {
    id: 'synthetique',
    label: 'Synthétique (tous fournisseurs)'
  }, {
    id: 'synthetique:deriv',
    label: 'Synthétique · Deriv uniquement'
  }];
  const ouvrirEdition = s => {
    setEditing(s.id);
    const mInit = Array.isArray(s.supportedMarkets) && s.supportedMarkets.length ? s.supportedMarkets : Array.isArray(s.marches) && s.marches.length ? s.marches : ['*'];
    setForm({
      title: s.title || '',
      content: s.content || s.structured?.summary || '',
      type: s.type || 'strategy',
      supportedMarkets: mInit
    });
    setMoteur(s.moteur ? {
      ...MOTEUR_VIDE,
      ...s.moteur
    } : null);
    setErr('');
  };
  const enregistrer = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await api('/knowledge/' + encodeURIComponent(editing), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ...form,
          moteur
        })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Modification refusée');
      setEditing(null);
      if (onSaved) await onSaved(); // recharge la liste ET les profils
      setRafraichirProfils(n => n + 1);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const [qualifBusy, setQualifBusy] = useState(null);
  const [qualifMsg, setQualifMsg] = useState('');
  const validerOuBasculer = async (s, actifVoulu) => {
    setBusy(true);
    setErr('');
    setQualifMsg('');
    try {
      const r = await api('/strategies/' + encodeURIComponent(s.id) + '/valider', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          actif: actifVoulu
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) throw new Error(d.error || 'Validation impossible');
      if (onSaved) await onSaved();
      setRafraichirProfils(n => n + 1);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const [autoCompleting, setAutoCompleting] = useState(false);
  const autoCompleterTout = async () => {
    setAutoCompleting(true);
    setErr('');
    setQualifMsg('');
    try {
      const r = await api('/strategies/complete-all', {
        method: 'POST'
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) throw new Error(d.error || 'Auto-complétion impossible');
      const n = Number(d.completedCount || 0);
      setQualifMsg(n > 0 ? `${n} stratégie(s) auto-complétée(s) et prête(s) à l'évaluation.` : 'Toutes les stratégies sont déjà complètes.');
      if (onSaved) await onSaved();
      setRafraichirProfils(x => x + 1);
    } catch (e) {
      setErr(e.message);
    } finally {
      setAutoCompleting(false);
    }
  };
  const qualifierPourAlertes = async s => {
    setQualifBusy(s.id);
    setErr('');
    setQualifMsg('');
    try {
      // 1. S'assurer que la fiche est active et complète avant qualification OOS
      await api('/strategies/' + encodeURIComponent(s.id) + '/valider', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          actif: true
        })
      }).catch(() => {});
      // 2. Lancer la qualification Walk-Forward OOS automatique (synchronise l'archive si besoin)
      const r = await api('/strategies/qualify-all', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          strategyIds: [s.id],
          autoSync: true
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) {
        throw new Error(d.error || d.reason || 'Qualification OOS refusée — vérifiez Quant Lab.');
      }
      const res = Array.isArray(d.results) ? d.results.find(x => x.id === s.id) || d.results[0] : null;
      const msg = res?.qualified || res?.publiable ? `Version validée et publiable pour les alertes (${s.title || s.id}).` : `Qualification terminée pour ${s.title || s.id} : ${res?.reason || res?.verdict || 'vérifiez les détails dans Quant Lab'}.`;
      setQualifMsg(msg);
      if (onSaved) await onSaved();
      setRafraichirProfils(n => n + 1);
    } catch (e) {
      setErr(e.message);
    } finally {
      setQualifBusy(null);
    }
  };

  // Recherche serveur (accents, pondération titre/tags/contenu, extrait).
  // En dessous de 2 caractères on affiche la liste complète.
  useEffect(() => {
    const query = q.trim();
    setSearchError('');
    setRemote(null);
    if (query.length < 2) {
      setRemote(null);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const r = await api('/search?q=' + encodeURIComponent(query));
        const d = await r.json();
        if (!r.ok || !Array.isArray(d.results)) throw Error('Recherche indisponible');
        if (alive) setRemote(d.results);
      } catch {
        if (alive) {
          setRemote(null);
          setSearchError('Recherche serveur indisponible. Filtrage local sur les titres et les tags.');
        }
      } finally {
        if (alive) setSearching(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q]);
  const listeRecherche = useMemo(() => {
    if (!remote) {
      const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
      return strategies.filter(s => terms.every(t => [s.title, ...(Array.isArray(s.tags) ? s.tags : [])].join(' ').toLowerCase().includes(t)));
    }
    const byId = new Map(strategies.map(s => [s.id, s]));
    return remote.map(r => {
      const s = byId.get(r.id);
      return s ? {
        ...s,
        _excerpt: r.excerpt,
        _score: r.score
      } : null;
    }).filter(Boolean);
  }, [strategies, remote, q]);
  const list = listeRecherche.filter(s => etatFiltre === 'all' || readiness(s) === etatFiltre).slice();
  if (sortMode === 'title') list.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'fr'));
  if (sortMode === 'recent') list.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  const pageSize = 18,
    pages = Math.max(1, Math.ceil(list.length / pageSize)),
    currentPage = Math.min(page, pages);
  const visible = list.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => setPage(1), [q, etatFiltre, sortMode]);
  return /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 14,
      flexWrap: 'wrap',
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 18,
      fontWeight: 800,
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-book",
    style: {
      color: '#60a5fa'
    }
  }), "Base de connaissance", /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(37,99,235,.14)',
      color: '#8fb4ff'
    }
  }, remote ? `${list.length} / ${strategies.length}` : strategies.length)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, searching && /*#__PURE__*/React.createElement(Spinner, {
    size: 14
  }), remote && !searching && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-magnifying-glass",
    style: {
      marginRight: 5
    }
  }), "plein-texte"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      maxWidth: 280,
      margin: 0
    },
    placeholder: "Rechercher (accents ignor\xE9s)\u2026",
    value: q,
    onChange: e => setQ(e.target.value)
  })))), typeof StrategyResearchLibrary === 'function' && /*#__PURE__*/React.createElement(StrategyResearchLibrary, {
    api: api
  }), readinessToolbar(), searchError && /*#__PURE__*/React.createElement("div", {
    className: "workspace-notice",
    role: "status"
  }, searchError), /*#__PURE__*/React.createElement("div", {
    className: "pro-library-toolbar"
  }, /*#__PURE__*/React.createElement("span", null, list.length, " r\xE9sultat(s) \xB7 ", strategies.length, " documents"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    disabled: autoCompleting || busy,
    onClick: autoCompleterTout,
    title: "Compl\xE8te automatiquement le moteur, les march\xE9s et les timeframes des fiches incompl\xE8tes"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-wand-magic-sparkles"
  }), autoCompleting ? 'Auto-complétion…' : 'Tout auto-compléter'), typeof onAdd === 'function' && /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ok sm",
    onClick: onAdd
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plus"
  }), "Ajouter"), /*#__PURE__*/React.createElement("label", null, "Tri ", /*#__PURE__*/React.createElement("select", {
    className: "fld",
    value: sortMode,
    onChange: e => setSortMode(e.target.value)
  }, /*#__PURE__*/React.createElement("option", {
    value: "relevance"
  }, "Pertinence"), /*#__PURE__*/React.createElement("option", {
    value: "recent"
  }, "Plus r\xE9cents"), /*#__PURE__*/React.createElement("option", {
    value: "title"
  }, "Titre A\u2013Z"))))), qualifMsg && /*#__PURE__*/React.createElement("div", {
    className: "workspace-notice",
    role: "status",
    style: {
      marginBottom: 12,
      color: '#34d399'
    }
  }, qualifMsg), list.length === 0 && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 34,
      textAlign: 'center',
      color: 'var(--muted)',
      fontSize: 13.5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-inbox",
    style: {
      fontSize: 26,
      color: 'var(--dim)',
      display: 'block',
      marginBottom: 10
    }
  }), q.trim() || etatFiltre !== 'all' ? /*#__PURE__*/React.createElement(React.Fragment, null, "Aucune strat\xE9gie ne correspond aux filtres actuels.") : /*#__PURE__*/React.createElement(React.Fragment, null, "Aucune strat\xE9gie pour l'instant \u2014 utilisez l'onglet \xAB Ajouter \xBB.")), /*#__PURE__*/React.createElement("div", {
    className: "grid-auto"
  }, visible.map((s, i) => /*#__PURE__*/React.createElement(Reveal, {
    key: s.id,
    delay: Math.min(i * 45, 360)
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel strategy-library-card"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: 17,
      height: '100%',
      display: 'flex',
      flexDirection: 'column'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 9,
      alignItems: 'flex-start'
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      fontSize: 14.5,
      fontWeight: 700,
      lineHeight: 1.35
    }
  }, s.title), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      flexShrink: 0,
      background: 'rgba(148,163,184,.12)',
      color: 'var(--muted)'
    }
  }, s.source || s.type)), readinessPanel(s), editing === s.id ? /*#__PURE__*/React.createElement("div", {
    style: {
      margin: '9px 0 11px',
      display: 'grid',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      margin: 0
    },
    value: form.title,
    onChange: e => setForm(f => ({
      ...f,
      title: e.target.value
    })),
    placeholder: "Titre"
  }), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Type d'entr\xE9e",
    style: {
      margin: 0
    },
    value: form.type,
    onChange: e => setForm(f => ({
      ...f,
      type: e.target.value
    }))
  }, /*#__PURE__*/React.createElement("option", {
    value: "strategy"
  }, "strat\xE9gie"), /*#__PURE__*/React.createElement("option", {
    value: "concept"
  }, "concept"), /*#__PURE__*/React.createElement("option", {
    value: "guide"
  }, "guide")), /*#__PURE__*/React.createElement("textarea", {
    className: "fld",
    rows: 7,
    style: {
      margin: 0,
      fontFamily: 'ui-monospace,monospace',
      fontSize: 12
    },
    value: form.content,
    onChange: e => setForm(f => ({
      ...f,
      content: e.target.value
    })),
    placeholder: "Contenu \u2014 ce texte conditionne les r\xE8gles qui seront appliqu\xE9es en mode \xAB Ma strat\xE9gie \xBB."
  }), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: 0,
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, "Les \xE9tiquettes et les r\xE8gles d'analyse sont recalcul\xE9es depuis ce texte."), /*#__PURE__*/React.createElement("div", {
    style: {
      border: '1px solid rgba(27,36,51,.7)',
      borderRadius: 8,
      padding: '10px 12px',
      display: 'grid',
      gap: 9
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 12.5
    }
  }, "Fonctionnement"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: moteur ? '#34d399' : 'var(--dim)'
    }
  }, moteur ? 'défini explicitement' : 'déduit du texte'), /*#__PURE__*/React.createElement("button", {
    onClick: () => setMoteur(m => m ? null : {
      ...MOTEUR_VIDE
    }),
    style: {
      marginLeft: 'auto',
      background: 'none',
      border: 'none',
      color: '#60a5fa',
      cursor: 'pointer',
      fontSize: 12
    }
  }, moteur ? 'Revenir à la déduction' : 'Définir le fonctionnement')), moteur && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)',
      marginBottom: 4
    }
  }, "Style de trading (fixe les unit\xE9s de temps)"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Style du moteur",
    style: {
      margin: 0,
      width: '100%'
    },
    value: moteur.style || '',
    onChange: e => setMoteur(m => ({
      ...m,
      style: e.target.value,
      timeframes: []
    }))
  }, STYLES_INFO.map(x => /*#__PURE__*/React.createElement("option", {
    key: x.id,
    value: x.id
  }, x.label)))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)',
      marginBottom: 4
    }
  }, "R\xE8gles appliqu\xE9es"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, REGLES_INFO.map(r => /*#__PURE__*/React.createElement("label", {
    key: r.id,
    style: {
      display: 'flex',
      gap: 5,
      alignItems: 'center',
      fontSize: 12,
      cursor: 'pointer'
    }
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: (moteur.regles || []).includes(r.id),
    onChange: () => setMoteur(m => ({
      ...m,
      regles: (m.regles || []).includes(r.id) ? (m.regles || []).filter(x => x !== r.id) : [...(m.regles || []), r.id]
    }))
  }), r.id, " \xB7 ", r.label)))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)',
      marginBottom: 4
    }
  }, "Unit\xE9s de temps examin\xE9es ensemble (alignement)"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, TF_INFO.map(t => /*#__PURE__*/React.createElement("label", {
    key: t,
    style: {
      display: 'flex',
      gap: 4,
      alignItems: 'center',
      fontSize: 12,
      cursor: 'pointer'
    }
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: (moteur.timeframes || []).includes(t),
    onChange: () => setMoteur(m => {
      // Le seuil suit le nombre d'unités cochées : 2 unités → 2
      // alignements exigés, 3 → 3, 4 → 4. C'est la règle de la
      // stratégie, pas un plafond de la plateforme.
      const liste = (m.timeframes || []).includes(t) ? (m.timeframes || []).filter(x => x !== t) : [...(m.timeframes || []), t];
      return {
        ...m,
        timeframes: liste,
        seuilAlignes: liste.length || 1
      };
    })
  }), t))), /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      fontSize: 11.5,
      marginTop: 6
    }
  }, "Toutes les unit\xE9s coch\xE9es doivent s'aligner : ", (moteur.timeframes || []).length || 0, " coch\xE9e(s) \u2192 seuil ", moteur.seuilAlignes || 1, ". Une strat\xE9gie en 2 unit\xE9s n'exige pas de 3e.")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "Force mini ", ((moteur.seuilForce || 0) * 100).toFixed(0), " %"), /*#__PURE__*/React.createElement("input", {
    type: "range",
    min: "0",
    max: "1",
    step: "0.05",
    value: moteur.seuilForce || 0,
    onChange: e => setMoteur(m => ({
      ...m,
      seuilForce: Number(e.target.value)
    })),
    style: {
      width: '100%'
    }
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "Unit\xE9s \xE0 aligner"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    type: "number",
    min: "1",
    max: "5",
    value: moteur.seuilAlignes || 2,
    onChange: e => setMoteur(m => ({
      ...m,
      seuilAlignes: Number(e.target.value)
    }))
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "Stop (\xD7 ATR)"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    type: "number",
    min: "0.5",
    max: "5",
    step: "0.5",
    value: moteur.atrStop || 1.5,
    onChange: e => setMoteur(m => ({
      ...m,
      atrStop: Number(e.target.value)
    }))
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "Fen\xEAtre des swings"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    type: "number",
    min: "1",
    max: "5",
    value: moteur.swingsWindow || 2,
    onChange: e => setMoteur(m => ({
      ...m,
      swingsWindow: Number(e.target.value)
    }))
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      flexWrap: 'wrap',
      alignItems: 'center'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, "March\xE9s :"), [...MARCHES_INFO, ...(form.supportedMarkets || []).filter(id => !MARCHES_INFO.some(m => m.id === id)).map(id => ({
    id,
    label: id
  }))].map(mk => /*#__PURE__*/React.createElement("label", {
    key: mk.id,
    style: {
      display: 'flex',
      gap: 4,
      alignItems: 'center',
      fontSize: 12,
      cursor: 'pointer'
    }
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: (form.supportedMarkets || []).includes(mk.id),
    onChange: () => setForm(f => {
      const cur = f.supportedMarkets || [];
      const next = cur.includes(mk.id) ? cur.filter(x => x !== mk.id) : [...cur, mk.id];
      return {
        ...f,
        supportedMarkets: next.length ? next : ['*']
      };
    })
  }), mk.label)))))) : /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)',
      lineHeight: 1.6,
      margin: '9px 0 11px',
      flex: 1
    }
  }, s._excerpt ? s._excerpt : `${(s.structured?.summary || s.content || '').slice(0, 190)}…`), err && /*#__PURE__*/React.createElement("div", {
    role: "alert",
    style: {
      color: '#f87171',
      fontSize: 12,
      marginBottom: 8
    }
  }, err), qualifMsg && /*#__PURE__*/React.createElement("div", {
    role: "status",
    style: {
      color: '#34d399',
      fontSize: 12,
      marginBottom: 8
    }
  }, qualifMsg), /*#__PURE__*/React.createElement("div", {
    style: {
      marginBottom: 11
    }
  }, (s.tags || []).slice(0, 6).map((t, k) => /*#__PURE__*/React.createElement("span", {
    key: k,
    className: "tag"
  }, t))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingTop: 10,
      borderTop: '1px solid rgba(27,36,51,.6)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-clock",
    style: {
      marginRight: 5
    }
  }), new Date(s.createdAt).toLocaleDateString('fr-FR')), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      alignItems: 'center'
    }
  }, editing !== s.id && (!s.type || s.type === 'strategy') && /*#__PURE__*/React.createElement(React.Fragment, null, (profilsReels?.get(s.id)?.specialistResearchOnly ? readiness(s) === 'inactive' : readiness(s) === 'inactive' || readiness(s) === 'incomplete' || s.knowledgeReview?.statut === 'a_verifier') ? /*#__PURE__*/React.createElement("button", {
    onClick: () => validerOuBasculer(s, true),
    disabled: busy || qualifBusy === s.id,
    style: {
      background: 'none',
      border: '1px solid rgba(52,211,153,.45)',
      borderRadius: 6,
      padding: '2px 8px',
      color: '#34d399',
      cursor: 'pointer',
      fontSize: 11.5
    }
  }, profilsReels?.get(s.id)?.specialistResearchOnly ? 'Activer la recherche' : 'Valider & Activer') : /*#__PURE__*/React.createElement("button", {
    onClick: () => validerOuBasculer(s, false),
    disabled: busy || qualifBusy === s.id,
    style: {
      background: 'none',
      border: '1px solid var(--border)',
      borderRadius: 6,
      padding: '2px 8px',
      color: 'var(--muted)',
      cursor: 'pointer',
      fontSize: 11.5
    }
  }, "D\xE9sactiver"), /*#__PURE__*/React.createElement("button", {
    onClick: () => qualifierPourAlertes(s),
    disabled: busy || qualifBusy !== null || profilsReels?.get(s.id)?.specialistResearchOnly,
    title: profilsReels?.get(s.id)?.specialistResearchOnly ? 'Qualification exacte non disponible : variante de recherche dans Quant Lab' : 'Valide la fiche et lance la qualification OOS pour obtenir une version publiable en alertes',
    style: {
      background: 'none',
      border: '1px solid rgba(56,189,248,.45)',
      borderRadius: 6,
      padding: '2px 8px',
      color: '#38bdf8',
      cursor: 'pointer',
      fontSize: 11.5
    }
  }, profilsReels?.get(s.id)?.specialistResearchOnly ? 'Recherche uniquement' : qualifBusy === s.id ? 'Qualification…' : 'Qualifier (Alertes)')), typeof s.sourceUrl === 'string' && /^https?:\/\//i.test(s.sourceUrl) && /*#__PURE__*/React.createElement("a", {
    href: s.sourceUrl,
    target: "_blank",
    rel: "noreferrer",
    style: {
      color: '#60a5fa',
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-external-link-alt"
  })), editing === s.id ? /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("button", {
    onClick: enregistrer,
    disabled: busy,
    style: {
      background: 'none',
      border: 'none',
      color: '#34d399',
      cursor: 'pointer',
      fontSize: 12.5
    }
  }, busy ? '…' : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-check"
  }), " Enregistrer")), /*#__PURE__*/React.createElement("button", {
    onClick: () => setEditing(null),
    style: {
      background: 'none',
      border: 'none',
      color: 'var(--muted)',
      cursor: 'pointer',
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-xmark"
  }))) : /*#__PURE__*/React.createElement("button", {
    onClick: () => ouvrirEdition(s),
    title: "Modifier le titre, le type et le contenu",
    style: {
      background: 'none',
      border: 'none',
      color: '#60a5fa',
      cursor: 'pointer',
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-pen"
  })), /*#__PURE__*/React.createElement("button", {
    "aria-label": 'Supprimer ' + (s.title || 'la stratégie'),
    onClick: () => {
      if (window.confirm('Supprimer cette stratégie de la base de connaissance ?')) onDelete(s.id);
    },
    style: {
      background: 'none',
      border: 'none',
      color: '#f87171',
      cursor: 'pointer',
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-trash"
  }))))))))), pages > 1 && /*#__PURE__*/React.createElement("div", {
    className: "pro-pagination"
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    disabled: currentPage <= 1,
    onClick: () => setPage(currentPage - 1)
  }, "Pr\xE9c\xE9dent"), /*#__PURE__*/React.createElement("span", null, "Page ", currentPage, " / ", pages), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    disabled: currentPage >= pages,
    onClick: () => setPage(currentPage + 1)
  }, "Suivant")));
}

/* ══════════════ HISTORIQUE ══════════════ */

function History({
  history
}) {
  const [query, setQuery] = useState('');
  const [direction, setDirection] = useState('all');
  const [page, setPage] = useState(1);
  const items = Array.isArray(history) ? history : [];
  const normalize = value => String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const counts = {
    BUY: 0,
    SELL: 0,
    other: 0
  };
  items.forEach(h => {
    counts[h.action === 'BUY' || h.action === 'SELL' ? h.action : 'other']++;
  });
  const matches = items.filter(h => (direction === 'all' || (direction === 'other' ? !['BUY', 'SELL'].includes(h.action) : h.action === direction)) && normalize([h.pair, h.timeframes, h.reason].join(' ')).includes(normalize(query.trim())));
  const pages = Math.max(1, Math.ceil(matches.length / 20)),
    current = Math.min(page, pages);
  return /*#__PURE__*/React.createElement("div", {
    className: "workspace-page history-workspace"
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel workspace-history-toolbar"
  }, /*#__PURE__*/React.createElement("div", {
    className: "workspace-heading"
  }, /*#__PURE__*/React.createElement("h2", null, "Historique des analyses"), /*#__PURE__*/React.createElement("p", null, "Consultez les d\xE9cisions enregistr\xE9es, pas des ex\xE9cutions broker.")), /*#__PURE__*/React.createElement("div", {
    className: "workspace-history-stats"
  }, [['Analyses', items.length], ['Achat', counts.BUY], ['Vente', counts.SELL], ['Autres décisions', counts.other]].map(([label, n]) => /*#__PURE__*/React.createElement("div", {
    key: label
  }, /*#__PURE__*/React.createElement("span", null, label), /*#__PURE__*/React.createElement("strong", null, n)))), /*#__PURE__*/React.createElement("div", {
    className: "workspace-filter-row"
  }, /*#__PURE__*/React.createElement("label", null, "Rechercher", /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: query,
    onChange: e => {
      setQuery(e.target.value);
      setPage(1);
    },
    placeholder: "Instrument, unit\xE9, raison\u2026"
  })), /*#__PURE__*/React.createElement("label", null, "D\xE9cision", /*#__PURE__*/React.createElement("select", {
    className: "fld",
    value: direction,
    onChange: e => {
      setDirection(e.target.value);
      setPage(1);
    }
  }, /*#__PURE__*/React.createElement("option", {
    value: "all"
  }, "Toutes"), /*#__PURE__*/React.createElement("option", {
    value: "BUY"
  }, "Achat"), /*#__PURE__*/React.createElement("option", {
    value: "SELL"
  }, "Vente"), /*#__PURE__*/React.createElement("option", {
    value: "other"
  }, "Autres d\xE9cisions"))), /*#__PURE__*/React.createElement("span", {
    className: "workspace-muted",
    role: "status"
  }, matches.length, " r\xE9sultat(s)"))), !matches.length ? /*#__PURE__*/React.createElement("div", {
    className: "panel workspace-empty"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-clock-rotate-left",
    "aria-hidden": "true"
  }), /*#__PURE__*/React.createElement("b", null, items.length ? 'Aucun résultat pour ces filtres' : 'Aucune analyse enregistrée'), /*#__PURE__*/React.createElement("p", null, items.length ? 'Modifiez la recherche ou la décision.' : 'Les analyses enregistrées apparaîtront ici.')) : /*#__PURE__*/React.createElement("div", {
    className: "panel workspace-history-list"
  }, matches.slice((current - 1) * 20, current * 20).map((h, i) => /*#__PURE__*/React.createElement("article", {
    key: h.id ?? i,
    className: "workspace-history-item"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("strong", null, h.pair || 'Instrument non renseigné'), /*#__PURE__*/React.createElement("span", {
    className: "workspace-muted"
  }, Array.isArray(h.timeframes) ? h.timeframes.join(' / ') : h.timeframes || 'Unités non renseignées')), /*#__PURE__*/React.createElement(ActionBadge, {
    action: h.action
  }), /*#__PURE__*/React.createElement("time", null, h.timestamp && Number.isFinite(new Date(h.timestamp).getTime()) ? new Date(h.timestamp).toLocaleString('fr-FR') : 'Date inconnue'), /*#__PURE__*/React.createElement("p", null, h.reason || 'Motif non renseigné')))), pages > 1 && /*#__PURE__*/React.createElement("div", {
    className: "pro-pagination"
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    disabled: current <= 1,
    onClick: () => setPage(current - 1)
  }, "Pr\xE9c\xE9dent"), /*#__PURE__*/React.createElement("span", null, "Page ", current, " / ", pages), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    disabled: current >= pages,
    onClick: () => setPage(current + 1)
  }, "Suivant")));
}

/* ══════════════ MARCHÉ EN DIRECT ══════════════ */

/* Graphique TradingView Lightweight Charts : chandeliers + volume + niveaux.
   Zoom, déplacement et échelle de prix sont natifs (molette, glisser-déposer). */
const CHART_GEOMETRY_LAYERS = [['sr', 'Support / résistance'], ['sd', 'Offre / demande'], ['triangle', 'Figures'], ['sweep', 'Balayages'], ['trend', 'Trendlines'], ['fib', 'Fibonacci'], ['golden', 'Golden Zone'], ['ote', 'OTE'], ['crt', 'CRT']];
const DEFAULT_GEOMETRY_LAYERS = Object.fromEntries(CHART_GEOMETRY_LAYERS.map(([key]) => [key, !['fib', 'golden', 'ote', 'crt'].includes(key)]));
function PriceChart({
  candles,
  levels,
  signal,
  height,
  symbol,
  tf,
  provider,
  report,
  calques = {},
  aiAnnotations = null,
  crtProjection = null,
  tpoProfile = null,
  showVolume = true,
  engineZones = null,
  onCrosshairTime = null,
  syncTime = null,
  onNeedMoreHistory = null,
  onCreateOrder = null
}) {
  const boxRef = useRef(null);
  const drawStorageKey = `5trade:drawings:${symbol || 'default'}`;
  const [drawTool, setDrawTool] = useState('none');
  const [indSma50, setIndSma50] = useState(false);
  const [indEma200, setIndEma200] = useState(false);
  const [indBb, setIndBb] = useState(false);
  const [manualDrawings, setManualDrawings] = useState(() => {
    try {
      const raw = localStorage.getItem(drawStorageKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [draftDrawing, setDraftDrawing] = useState(null);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(drawStorageKey);
      setManualDrawings(raw ? JSON.parse(raw) : []);
    } catch {
      setManualDrawings([]);
    }
    setDraftDrawing(null);
  }, [drawStorageKey]);
  useEffect(() => {
    try {
      localStorage.setItem(drawStorageKey, JSON.stringify(manualDrawings));
    } catch {}
  }, [drawStorageKey, manualDrawings]);
  const overlayRef = useRef(null);
  const api = useRef({
    chart: null,
    series: null,
    vol: null,
    lines: [],
    aiLines: [],
    full: true
  });
  // Suit le couple symbole/unité de temps : tout changement impose un
  // rechargement COMPLET de la série. Sans cela, un simple update() sur un
  // symbole dont l'échelle de prix est très différente (BTC ≈ 83 000 →
  // Volatility 75 ≈ 43 000) laissait un graphique vide.
  const snapshotRef = useRef(null);
  // Sans la bibliothèque, mieux vaut le dire que laisser un cadre vide.
  const [libMissing, setLibMissing] = useState(!window.LightweightCharts);
  // La bibliothèque peut arriver APRÈS le premier rendu (repli CDN) : on guette
  // sa disponibilité pour dessiner dès qu'elle est là, au lieu de rester sur un
  // cadre vide jusqu'au prochain rechargement de page.
  const [libPrete, setLibPrete] = useState(!!window.LightweightCharts);
  // Compteur de ce qui est REELLEMENT dessine : la preuve visible que le calque
  // tourne. Sans lui, un calque inactif et un graphique sans zones se
  // ressemblent (un cadre vide).
  const [zonesTracees, setZonesTracees] = useState(null);
  const autoDraw = useMemo(() => calques.autoDraw === false ? null : window.FiveTradeAutoDraw?.analyze(candles, tf, {
    symbol,
    provider
  }), [candles, tf, symbol, provider, calques.autoDraw]);
  const utLabel = window.FiveTradeAutoDraw?.labels[tf] || String(tf || '').toUpperCase();
  useEffect(() => {
    if (window.LightweightCharts) {
      setLibPrete(true);
      setLibMissing(false);
      return;
    }
    const reveil = () => {
      if (window.LightweightCharts) {
        setLibPrete(true);
        setLibMissing(false);
      }
    };
    window.addEventListener('lwc-pret', reveil);
    const veille = setInterval(() => {
      if (window.LightweightCharts) {
        setLibPrete(true);
        setLibMissing(false);
        clearInterval(veille);
      }
    }, 500);
    return () => {
      window.removeEventListener('lwc-pret', reveil);
      clearInterval(veille);
    };
  }, []);
  useEffect(() => {
    const box = boxRef.current;
    const LC = window.LightweightCharts;
    if (!box || !LC) {
      setLibMissing(true);
      return;
    }
    setLibMissing(false);
    const chart = LC.createChart(box, {
      layout: {
        background: {
          type: 'solid',
          color: '#0C1419'
        },
        textColor: '#9DB0B8',
        fontSize: 11,
        fontFamily: 'ui-sans-serif, system-ui, sans-serif'
      },
      grid: {
        vertLines: {
          color: 'rgba(148,163,184,.07)'
        },
        horzLines: {
          color: 'rgba(148,163,184,.07)'
        }
      },
      crosshair: {
        mode: LC.CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(148,163,184,.55)',
          width: 1,
          style: LC.LineStyle.Dashed,
          labelBackgroundColor: '#1e293b'
        },
        horzLine: {
          color: 'rgba(148,163,184,.55)',
          width: 1,
          style: LC.LineStyle.Dashed,
          labelBackgroundColor: '#1e293b'
        }
      },
      rightPriceScale: {
        borderColor: 'rgba(148,163,184,.18)',
        scaleMargins: {
          top: 0.08,
          bottom: 0.24
        }
      },
      timeScale: {
        borderColor: 'rgba(148,163,184,.18)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4
      },
      localization: {
        locale: 'fr-FR'
      },
      handleScroll: true,
      handleScale: true
    });
    const series = chart.addCandlestickSeries({
      upColor: '#56D4AA',
      downColor: '#FF8C8F',
      borderUpColor: '#56D4AA',
      borderDownColor: '#FF8C8F',
      wickUpColor: '#56D4AA',
      wickDownColor: '#FF8C8F',
      priceLineVisible: true,
      priceLineColor: 'rgba(255,255,255,.4)',
      priceLineStyle: LC.LineStyle.Dashed
    });
    const vol = showVolume ? chart.addHistogramSeries({
      priceFormat: {
        type: 'volume'
      },
      priceScaleId: 'vol',
      lastValueVisible: false,
      priceLineVisible: false
    }) : null;
    if (vol) chart.priceScale('vol').applyOptions({
      scaleMargins: {
        top: 0.82,
        bottom: 0
      }
    });
    const line = (color, w = 2) => chart.addLineSeries({
      color,
      lineWidth: w,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false
    });
    api.current = {
      chart,
      series,
      vol,
      ema9: line('#fbbf24'),
      ema21: line('#38bdf8'),
      sma50: line('#a78bfa', 1.5),
      ema200: line('#f472b6', 1.5),
      bbUp: line('rgba(56,189,248,.55)', 1),
      bbLow: line('rgba(56,189,248,.55)', 1),
      lines: [],
      full: true
    };
    snapshotRef.current = null;
    const chHandler = param => {
      if (typeof onCrosshairTime !== 'function') return;
      let t = param?.time ?? null;
      if (t && typeof t === 'object' && Number.isFinite(t.year)) t = Math.floor(Date.UTC(t.year, t.month - 1, t.day) / 1000);
      onCrosshairTime(Number.isFinite(t) ? t : null);
    };
    try {
      chart.subscribeCrosshairMove(chHandler);
    } catch {}

    // La taille ne doit jamais rester à zéro : dans un onglet en arrière-plan
    // ou un panneau pas encore disposé, clientWidth vaut 0 et le graphique
    // resterait invisible. On remesure à plusieurs moments.
    const fit = () => {
      const w = box.clientWidth,
        h = box.clientHeight;
      if (w > 0 && h > 0) chart.applyOptions({
        width: w,
        height: h
      });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    const t1 = setTimeout(fit, 250);
    const t2 = setTimeout(fit, 1200);
    return () => {
      try {
        chart.unsubscribeCrosshairMove(chHandler);
      } catch {}
      clearTimeout(t1);
      clearTimeout(t2);
      ro.disconnect();
      chart.remove();
      api.current = {
        chart: null,
        series: null,
        vol: null,
        lines: [],
        full: true
      };
    };
  }, [libPrete, showVolume]);

  // setData au premier chargement (ou après changement de symbole/timeframe),
  // puis update du seul dernier point : c'est ce qui rend le direct fluide.
  useEffect(() => {
    // Toute erreur de dessin est rattrapée ici : elle ne doit jamais remonter à
    // React et faire disparaître toute l'interface (erreur vécue).
    try {
      const {
        chart,
        series,
        vol,
        ema9,
        ema21,
        sma50,
        ema200,
        bbUp,
        bbLow
      } = api.current;
      const graph = window.FiveTradeChartSeries;
      if (!series || !graph) return;
      const scoped = JSON.stringify([symbol, tf, provider]),
        old = api.current.full ? null : snapshotRef.current;
      const next = graph.snapshot(old, candles, scoped),
        bars = next.state.bars;
      const point = c => ({
        time: graph.toTime(c),
        open: c.o,
        high: c.h,
        low: c.l,
        close: c.c
      });
      if (next.mode === 'clear' || next.mode === 'replace') {
        series.setData(bars.map(point));
        if (vol) vol.setData(bars.map(graph.volume));
        if (next.fit) chart.timeScale().fitContent();
        if (!bars.length) series.setMarkers([]);
      } else if (next.mode === 'update') {
        const last = bars.at(-1);
        series.update(point(last));
        if (vol) vol.update(graph.volume(last));
      }
      const before = (old?.bars || []).filter(x => x.closed === true),
        after = bars.filter(x => x.closed === true);
      const refreshEma = before.length !== after.length || after.some((x, i) => x.t !== before[i]?.t || x.c !== before[i]?.c);
      if (!old || refreshEma || api.current.emaVisible !== !!calques.ema) {
        ema9?.setData(calques.ema ? graph.ema(bars, 9) : []);
        ema21?.setData(calques.ema ? graph.ema(bars, 21) : []);
        api.current.emaVisible = !!calques.ema;
      }
      if (!old || refreshEma || api.current.indKey !== `${indSma50}|${indEma200}|${indBb}`) {
        const closedBars = bars.filter(b => b.closed !== false);
        const smaData = n => {
          const out = [];
          for (let i = n - 1; i < closedBars.length; i++) {
            let s = 0;
            for (let k = 0; k < n; k++) s += closedBars[i - k].c;
            out.push({
              time: graph.toTime(closedBars[i]),
              value: s / n
            });
          }
          return out;
        };
        sma50?.setData(indSma50 ? smaData(50) : []);
        ema200?.setData(indEma200 ? graph.ema(bars, 200) : []);
        if (indBb && closedBars.length >= 20) {
          const up = [],
            lo = [];
          for (let i = 19; i < closedBars.length; i++) {
            let s = 0;
            for (let k = 0; k < 20; k++) s += closedBars[i - k].c;
            const m = s / 20;
            let v = 0;
            for (let k = 0; k < 20; k++) v += (closedBars[i - k].c - m) ** 2;
            const sd = Math.sqrt(v / 20),
              t = graph.toTime(closedBars[i]);
            up.push({
              time: t,
              value: m + 2 * sd
            });
            lo.push({
              time: t,
              value: m - 2 * sd
            });
          }
          bbUp?.setData(up);
          bbLow?.setData(lo);
        } else {
          bbUp?.setData([]);
          bbLow?.setData([]);
        }
        api.current.indKey = `${indSma50}|${indEma200}|${indBb}`;
      }
      api.current.lastClose = bars.at(-1)?.c ?? null;
      api.current.lastTime = bars.length ? graph.toTime(bars.at(-1)) : null;
      snapshotRef.current = next.state;
      api.current.full = false;
    } catch (e) {
      api.current.full = true;
    }
  }, [candles, symbol, tf, provider, libPrete, calques.ema, indSma50, indEma200, indBb]);

  // Niveaux calculés (FVG, order blocks, swings, liquidité) en lignes de prix
  useEffect(() => {
    const {
      series
    } = api.current;
    if (!series) return;
    api.current.lines.forEach(l => {
      try {
        series.removePriceLine(l);
      } catch (e) {}
    });
    api.current.lines = [];
    if (calques.niveaux === false || !candles?.length) return;
    // L'axe ne supporte pas vingt-cinq étiquettes : elles se chevauchaient, se
    // superposaient au prix et rendaient le graphique illisible. On garde les
    // niveaux qui décident — les plus proches du prix — plus le support et la
    // résistance les plus proches, et on ANNONCE les autres au lieu de les
    // faire disparaître en silence.
    const tous = (levels || []).filter(l => Number.isFinite(l.price));
    const MAX_NIVEAUX = 6;
    const ref = Number.isFinite(api.current.lastClose) ? api.current.lastClose : tous.length ? tous.map(l => l.price).sort((a, b) => a - b)[Math.floor(tous.length / 2)] : null;
    let gardes = tous;
    if (ref !== null && tous.length > MAX_NIVEAUX) {
      const choisis = [...tous].sort((a, b) => Math.abs(a.price - ref) - Math.abs(b.price - ref)).slice(0, MAX_NIVEAUX);
      const plusBas = tous.filter(l => l.price <= ref).sort((a, b) => b.price - a.price)[0];
      const plusHaut = tous.filter(l => l.price >= ref).sort((a, b) => a.price - b.price)[0];
      for (const l of [plusBas, plusHaut]) {
        if (!l || choisis.includes(l)) continue;
        const loin = choisis.reduce((p, c) => Math.abs(c.price - ref) > Math.abs(p.price - ref) ? c : p, choisis[0]);
        choisis.splice(choisis.indexOf(loin), 1, l);
      }
      gardes = choisis;
    }
    api.current.niveauxMasques = Math.max(0, tous.length - gardes.length);
    api.current.lines = gardes.map(l => {
      const color = l.side === 'support' ? 'rgba(34,211,138,.8)' : l.side === 'resistance' ? 'rgba(242,84,91,.8)' : l.side === 'liquidité' ? 'rgba(245,158,11,.75)' : 'rgba(96,165,250,.75)';
      return series.createPriceLine({
        price: l.price,
        color,
        lineWidth: 1,
        lineStyle: window.LightweightCharts.LineStyle.Dashed,
        axisLabelVisible: true,
        title: l.kind
      });
    });
  }, [levels, calques.niveaux, calques.autoDraw, autoDraw, candles?.length, symbol, tf, provider, libPrete]);

  // Tracés IA en direct (lignes + marqueurs sur la série TradingView)
  useEffect(() => {
    const {
      series
    } = api.current;
    if (!series) return;
    (api.current.aiLines || []).forEach(l => {
      try {
        series.removePriceLine(l);
      } catch (e) {}
    });
    api.current.aiLines = [];
    const lines = Array.isArray(aiAnnotations?.lines) ? aiAnnotations.lines : [];
    api.current.aiLines = lines.filter(l => l && Number.isFinite(Number(l.price))).map(l => series.createPriceLine({
      price: Number(l.price),
      color: l.color || '#a78bfa',
      lineWidth: 2,
      lineStyle: l.style === 'dotted' ? window.LightweightCharts.LineStyle.Dotted : window.LightweightCharts.LineStyle.Dashed,
      axisLabelVisible: true,
      title: l.title || 'IA'
    }));
  }, [aiAnnotations, candles?.length, symbol, tf, libPrete]);

  // Marqueurs indépendants : conserver les motifs en même temps que le signal réel + structure enrichie.
  useEffect(() => {
    const {
      series
    } = api.current;
    if (!series) return;
    const graph = window.FiveTradeChartSeries;
    const known = new Set((candles || []).filter(b => b.closed === true).map(b => Math.floor(b.t / 1000)));
    const marks = (aiAnnotations?.markers || []).filter(m => known.has(Number(m.time))).slice(-4).map(m => ({
      time: Number(m.time),
      position: m.position || 'belowBar',
      shape: m.shape || 'circle',
      color: m.color || '#a78bfa',
      text: m.text || 'Motif'
    }));
    if (autoDraw && calques.structure !== false) {
      for (const sp of (autoDraw.structurePoints || []).slice(-6)) {
        if (!known.has(Number(sp.at))) continue;
        const bull = sp.tag === 'HH' || sp.tag === 'HL';
        marks.push({
          time: Number(sp.at),
          position: sp.kind === 'high' ? 'aboveBar' : 'belowBar',
          shape: 'circle',
          color: bull ? '#34d399' : '#f87171',
          text: sp.tag
        });
      }
      for (const brk of (autoDraw.breaks || []).slice(-3)) {
        if (!known.has(Number(brk.at))) continue;
        const bull = brk.direction === 'BULLISH';
        marks.push({
          time: Number(brk.at),
          position: bull ? 'belowBar' : 'aboveBar',
          shape: bull ? 'arrowUp' : 'arrowDown',
          color: bull ? '#2dd4bf' : '#fb7185',
          text: 'BOS'
        });
      }
      for (const rt of (autoDraw.retests || []).slice(-2)) {
        if (!known.has(Number(rt.at))) continue;
        marks.push({
          time: Number(rt.at),
          position: rt.direction === 'BULLISH' ? 'belowBar' : 'aboveBar',
          shape: 'square',
          color: '#fbbf24',
          text: 'Retest'
        });
      }
      for (const ct of (autoDraw.continuations || []).slice(-2)) {
        if (!known.has(Number(ct.at))) continue;
        const bull = ct.direction === 'BULLISH';
        marks.push({
          time: Number(ct.at),
          position: bull ? 'belowBar' : 'aboveBar',
          shape: bull ? 'arrowUp' : 'arrowDown',
          color: '#38bdf8',
          text: 'Cont.'
        });
      }
    }
    const step = {
      '1m': 60000,
      '5m': 300000,
      '15m': 900000,
      '30m': 1800000,
      '1h': 3600000,
      '2h': 7200000,
      '4h': 14400000,
      '8h': 28800000,
      '1d': 86400000
    }[tf];
    const tAt = signal && graph?.markerTime(candles, signal, step);
    if (Number.isFinite(tAt)) {
      const buy = signal.direction === 'BUY' || signal.sens === 'long' || signal.direction === 'long';
      const confirmed = signal.status === 'confirme' && signal.levels;
      marks.push({
        time: tAt,
        position: buy ? 'belowBar' : 'aboveBar',
        color: confirmed ? buy ? '#22d38a' : '#f2545b' : '#94a3b8',
        shape: buy ? 'arrowUp' : 'arrowDown',
        text: (confirmed ? 'SETUP ' : 'RÈGLES ') + (buy ? 'ACHAT ' : 'VENTE ') + utLabel
      });
    }
    try {
      series.setMarkers(marks.sort((a, b) => a.time - b.time));
    } catch {}
  }, [aiAnnotations, signal, candles, symbol, tf, provider, libPrete, utLabel, autoDraw, calques.structure]);

  // ── Calque de zones : OB, FVG, liquidité, premium/discount, OTE ──
  // Tout est redessiné quand les données changent, quand on zoome ou qu'on
  // déplace le graphique, et quand la taille change. C'est ce qui fait bouger
  // les zones AVEC le prix au lieu d'afficher un dessin figé.
  useEffect(() => {
    const {
      chart,
      series
    } = api.current;
    const cvs = overlayRef.current;
    if (!chart || !series || !cvs) return;
    // Le rapport courant est stocké ici : dessiner() le relit à chaque redessin.
    api.current.report = report;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const dessiner = () => {
      const w = cvs.clientWidth,
        h = cvs.clientHeight;
      if (!w || !h) return;
      const cw = Math.round(w * dpr),
        chh = Math.round(h * dpr);
      if (cvs.width !== cw || cvs.height !== chh) {
        cvs.width = cw;
        cvs.height = chh;
      }
      const ctx = cvs.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const rep = api.current.report || {};
      if (!candles?.length) return;
      const compte = {
        ob: 0,
        fvg: 0,
        liq: 0,
        sweep: 0,
        labels: 0,
        sd: 0,
        triangle: 0,
        sr: 0,
        trend: 0,
        fib: 0,
        golden: 0,
        ote: 0,
        crt: 0,
        tpo: 0
      };
      let plotW = w,
        plotH = h;
      try {
        plotW = Math.max(0, w - chart.priceScale('right').width());
        plotH = Math.max(0, h - chart.timeScale().height());
      } catch {}
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      // Budget de TEXTE : toutes les zones restent tracées, mais seules quelques
      // unes portent un libellé. Vingt-cinq étiquettes au même x se
      // chevauchaient et rendaient le graphique illisible ; les tracés, eux,
      // restent lisibles.
      const BUDGET_LABELS = 9;
      const peutEtiqueter = () => compte.labels < BUDGET_LABELS;
      const labelBoxes = [];
      const drawLabel = (text, x, y, color) => {
        if (!text || !peutEtiqueter()) return;
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        const width = ctx.measureText(text).width + 10;
        if (width > plotW) return;
        const left = Math.max(2, Math.min(x, plotW - width - 2)),
          base = Math.max(2, Math.min(y, plotH - 17));
        const top = [base, base - 19, base + 19, base - 38, base + 38].find(v => v >= 2 && v + 16 <= plotH && !labelBoxes.some(q => left < q.x + q.w + 3 && left + width + 3 > q.x && v < q.y + 19 && v + 19 > q.y));
        if (top === undefined) return;
        if (top !== base) {
          ctx.strokeStyle = color;
          ctx.lineWidth = .7;
          ctx.beginPath();
          ctx.moveTo(left + 4, base + 8);
          ctx.lineTo(left + 4, top + 8);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(12,20,25,.96)';
        ctx.fillRect(left, top, width, 16);
        ctx.fillStyle = color;
        ctx.fillText(text, left + 5, top + 11);
        labelBoxes.push({
          x: left,
          y: top,
          w: width
        });
        compte.labels++;
      };

      // Conversion temps → pixel, prix → pixel. null si hors de la vue.
      const X = t => {
        try {
          const v = chart.timeScale().timeToCoordinate(t);
          return Number.isFinite(v) ? v : null;
        } catch (e) {
          return null;
        }
      };
      const Y = p => {
        try {
          const v = series.priceToCoordinate(p);
          return Number.isFinite(v) ? v : null;
        } catch (e) {
          return null;
        }
      };
      // Alias utilisés par les sections zones IA, zones moteur et tracés
      // manuels plus bas : sans lui, tout tracé manuel (Ligne H, Tendance,
      // Zone, Fib, Mesure, Long/Short) lève « yDe is not defined » et fait
      // tomber l'écran derrière la frontière d'erreur.
      const xDe = X,
        yDe = Y;
      const tFin = api.current.lastTime;
      if (!Number.isFinite(tFin)) {
        ctx.restore();
        return;
      }
      const zone = (t0, t1, p1, p2, fond, bord, etiquette) => {
        const x0 = X(t0),
          x1 = X(t1),
          y0 = Y(p1),
          y1 = Y(p2);
        if (x0 === null || x1 === null || y0 === null || y1 === null) return;
        const g = Math.max(0, Math.min(x0, x1)),
          d = Math.min(plotW, Math.max(x0, x1));
        const ht = Math.max(0, Math.min(y0, y1)),
          bs = Math.min(plotH, Math.max(y0, y1));
        if (d < g || bs < ht) return;
        if (d < 0 || g > w || bs < 0 || ht > h) return;
        const lg = Math.max(2, d - g),
          hh = Math.max(1.5, bs - ht);
        ctx.fillStyle = fond;
        ctx.fillRect(g, ht, lg, hh);
        if (bord) {
          ctx.strokeStyle = bord;
          ctx.lineWidth = 1;
          ctx.strokeRect(g + .5, ht + .5, lg - 1, hh - 1);
        }
        if (etiquette) drawLabel(etiquette, g + 4, ht + 2, bord || '#e2e8f0');
        return true;
      };
      const bande = (p1, p2, fond, bord, etiquette) => {
        const y0 = Y(p1),
          y1 = Y(p2);
        if (y0 === null || y1 === null) return;
        const ht = Math.min(y0, y1),
          bs = Math.max(y0, y1);
        if (bs < 0 || ht > h) return;
        ctx.fillStyle = fond;
        ctx.fillRect(0, ht, w, Math.max(1.5, bs - ht));
        if (bord) {
          ctx.strokeStyle = bord;
          ctx.setLineDash([5, 4]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, ht + .5);
          ctx.lineTo(w, ht + .5);
          ctx.moveTo(0, bs - .5);
          ctx.lineTo(w, bs - .5);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (etiquette && bs - ht > 12) drawLabel(etiquette + ' ' + utLabel, 6, ht + 2, bord || '#e2e8f0');
      };

      // Tracés locaux, calculés exclusivement à partir des clôtures de cette unité.
      if (autoDraw) {
        const visible = key => calques.geometry?.[key] ?? DEFAULT_GEOMETRY_LAYERS[key];
        const drawLevel = (l, key) => {
          const x = X(l.from),
            y = Y(l.price);
          if (x === null || y === null || x >= plotW || y < 0 || y > plotH) return;
          ctx.strokeStyle = l.color;
          ctx.lineWidth = 1;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(Math.max(0, x), y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          drawLabel(l.label, Math.max(3, plotW - 145), y - 18, l.color);
          compte[key]++;
        };
        if (visible('sr')) for (const l of autoDraw.levels) drawLevel(l, 'sr');
        if (visible('fib')) for (const l of autoDraw.fibonacci) if (l.status !== 'invalidated') drawLevel(l, 'fib');
        if (visible('crt') && !['INVALIDATED', 'EXPIRED'].includes((crtProjection ?? autoDraw.crtStudy)?.status)) for (const l of crtProjection?.levels ?? autoDraw.crt) drawLevel(l, 'crt');
        if (visible('sd')) for (const z of autoDraw.zones) if (zone(z.from, z.to, z.low, z.high, z.fill, z.color, z.label)) compte.sd++;
        for (const z of autoDraw.fibZones) {
          const key = z.kind === 'ote' ? 'ote' : 'golden';
          if (z.status !== 'invalidated' && visible(key) && zone(z.from, z.to, z.low, z.high, z.fill || 'rgba(214,166,79,.10)', z.color, z.label)) compte[key]++;
        }
        const drawSegment = (s, color, dash) => {
          const x1 = X(s.from),
            x2 = X(s.to),
            y1 = Y(s.p1),
            y2 = Y(s.p2);
          if ([x1, x2, y1, y2].some(x => x === null) || Math.max(x1, x2) < 0 || Math.min(x1, x2) > plotW || Math.max(y1, y2) < 0 || Math.min(y1, y2) > plotH) return false;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
          ctx.setLineDash(dash);
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.setLineDash([]);
          if (s.label) drawLabel(s.label, x1, y1 - 18, color);
          return true;
        };
        if (visible('triangle')) for (const s of autoDraw.segments) if (drawSegment(s, '#93c5fd', [5, 3]) && s.label) compte.triangle++;
        if (visible('trend')) for (const s of autoDraw.trendlines) if (drawSegment({
          ...s,
          label: s.label + ' · ' + ({
            candidate: 'candidate',
            confirmed: 'confirmée',
            broken: 'cassée',
            retested: 'retestée',
            false_break: 'fausse cassure'
          }[s.status] || s.status)
        }, '#7dd3fc', s.status === 'confirmed' ? [] : [5, 3])) compte.trend++;
        if (visible('sweep')) for (const s of autoDraw.sweeps) {
          const x = X(s.at),
            x0 = X(s.from),
            y = Y(s.price),
            level = Y(s.level);
          if ([x, x0, y, level].some(v => v === null)) continue;
          ctx.strokeStyle = '#c084fc';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x0, level);
          ctx.lineTo(x, level);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#c084fc';
          const dir = s.kind === 'high' ? -1 : 1;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - 5, y + dir * 8);
          ctx.lineTo(x + 5, y + dir * 8);
          ctx.closePath();
          ctx.fill();
          drawLabel(s.label, x + 7, y + dir * 8 - 8, '#c084fc');
          compte.sweep++;
        }
      }
      // Order blocks : de leur bougie d'origine jusqu'à maintenant.
      if (calques.zones !== false) {
        for (const ob of (rep.orderBlocks || []).slice(-3)) {
          const t0 = Math.floor((ob.t || 0) / 1000);
          if (!t0 || !Number.isFinite(ob.low) || !Number.isFinite(ob.high)) continue;
          const haussier = /bull|haus/i.test(String(ob.type || ''));
          compte.ob++;
          zone(t0, tFin, ob.low, ob.high, haussier ? 'rgba(34,211,138,.10)' : 'rgba(242,84,91,.10)', haussier ? 'rgba(34,211,138,.42)' : 'rgba(242,84,91,.42)', 'OB ' + (haussier ? 'haussier' : 'baissier') + ' ' + utLabel);
        }
        // Déséquilibres (FVG)
        for (const f of (rep.fvgs || []).slice(-3)) {
          const t0 = Math.floor((f.t || 0) / 1000);
          if (!t0 || !Number.isFinite(f.low) || !Number.isFinite(f.high)) continue;
          const haussier = /bull|haus/i.test(String(f.type || ''));
          compte.fvg++;
          zone(t0, tFin, f.low, f.high, haussier ? 'rgba(96,165,250,.10)' : 'rgba(251,191,36,.10)', haussier ? 'rgba(96,165,250,.40)' : 'rgba(251,191,36,.40)', 'FVG ' + (haussier ? 'haussier' : 'baissier') + ' ' + utLabel);
        }
        // Les bandes de contexte premium/discount restent distinctes de l’OTE Fibonacci.
        const pd = rep.premiumDiscount;
        if (pd && Number.isFinite(pd.equilibrium) && Number.isFinite(pd.high) && Number.isFinite(pd.low)) {
          bande(pd.equilibrium, pd.high, 'rgba(242,84,91,.045)', 'rgba(242,84,91,.35)', 'PREMIUM');
          bande(pd.low, pd.equilibrium, 'rgba(34,211,138,.045)', 'rgba(34,211,138,.35)', 'DISCOUNT');
        }
      }

      // Liquidité : là où sont posés les stops.
      if (calques.structure !== false) {
        if (autoDraw && Array.isArray(autoDraw.breakerBlocks)) {
          for (const bb of autoDraw.breakerBlocks) {
            if (!bb || !Number.isFinite(bb.low) || !Number.isFinite(bb.high)) continue;
            compte.ob++;
            zone(bb.from, bb.to, bb.low, bb.high, bb.fill || 'rgba(56,189,248,.12)', bb.color || '#38bdf8', bb.label || 'Breaker ' + utLabel);
          }
        }
        ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
        for (const l of (rep.liquidity || []).filter(l => Number.isFinite(l.price)).sort((a, b) => Math.abs(a.price - api.current.lastClose) - Math.abs(b.price - api.current.lastClose)).slice(0, 3)) {
          const y = Y(l.price);
          if (y === null || y < 0 || y > h) continue;
          ctx.strokeStyle = 'rgba(245,158,11,.55)';
          ctx.setLineDash([2, 4]);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, y + .5);
          ctx.lineTo(w, y + .5);
          ctx.stroke();
          ctx.setLineDash([]);
          compte.liq++;
          if (peutEtiqueter()) {
            ctx.fillStyle = 'rgba(245,158,11,.9)';
            drawLabel((l.type || 'Liquidité') + ' ' + utLabel, 6, y - 18, '#fbbf24');
          }
        }
      }

      // Balayages : l'extrême atteint est entouré.
      if (calques.sweeps !== false && !autoDraw) {
        for (const s of (rep.sweeps || []).slice(-3)) {
          const x = X(Math.floor((s.at || 0) / 1000));
          const y = Y(s.extreme || s.level);
          if (x === null || y === null) continue;
          compte.sweep++;
          ctx.strokeStyle = 'rgba(167,139,250,.85)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(x, y, 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // TPO (temps-prix), délibérément distinct du POC pondéré par le volume.
      if (calques.tpo && tpoProfile) {
        for (const [label, price] of [['POC', tpoProfile.poc], ['VAH', tpoProfile.vah], ['VAL', tpoProfile.val]]) {
          const y = Y(price);
          if (y === null || y < 0 || y > plotH) continue;
          const ink = '#22d3ee';
          ctx.strokeStyle = ink;
          ctx.lineWidth = label === 'POC' ? 1.5 : 1;
          ctx.setLineDash(label === 'POC' ? [7, 3] : [2, 5]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          drawLabel('TPO ' + label + ' ' + utLabel, Math.max(3, plotW - 116), y - 18, ink);
          compte.tpo++;
        }
      }

      // Order Flow : POC (Point of Control), VAH/VAL et Imbalances
      if (calques.orderflow !== false && rep.volumeProfile) {
        const vp = rep.volumeProfile;
        // Ligne POC (rouge écarlate / orange institutionnel)
        if (vp.poc && Number.isFinite(vp.poc)) {
          const yPoc = Y(vp.poc);
          if (yPoc !== null && yPoc >= 0 && yPoc <= h) {
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 2]);
            ctx.beginPath();
            ctx.moveTo(0, yPoc + 0.5);
            ctx.lineTo(w, yPoc + 0.5);
            ctx.stroke();
            ctx.setLineDash([]);
            if (peutEtiqueter()) {
              ctx.fillStyle = '#ef4444';
              ctx.font = 'bold 10px monospace';
              ctx.fillText(`POC ${vp.poc.toFixed(2)}`, 8, yPoc - 4);
              compte.labels++;
            }
          }
        }
        // VAH / VAL (Value Area 70%)
        if (vp.vah && vp.val && Number.isFinite(vp.vah) && Number.isFinite(vp.val)) {
          const yVah = Y(vp.vah),
            yVal = Y(vp.val);
          if (yVah !== null && yVal !== null) {
            ctx.fillStyle = 'rgba(59, 130, 246, 0.05)';
            ctx.fillRect(0, Math.min(yVah, yVal), w, Math.abs(yVal - yVah));
            ctx.strokeStyle = 'rgba(59, 130, 246, 0.4)';
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 4]);
            ctx.beginPath();
            ctx.moveTo(0, yVah + 0.5);
            ctx.lineTo(w, yVah + 0.5);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(0, yVal + 0.5);
            ctx.lineTo(w, yVal + 0.5);
            ctx.stroke();
            ctx.setLineDash([]);
            if (peutEtiqueter()) {
              ctx.fillStyle = '#60a5fa';
              ctx.font = '9.5px monospace';
              ctx.fillText(`VAH ${vp.vah.toFixed(2)}`, 8, yVah - 3);
              ctx.fillText(`VAL ${vp.val.toFixed(2)}`, 8, yVal + 11);
              compte.labels += 2;
            }
          }
        }
      }

      // Tracé visuel du setup de trade institutionnel (Entrée, SL, TP1, TP2)
      if (calques.niveaux !== false && signal && signal.levels) {
        const lv = signal.levels;
        const e = Number(lv.entry),
          sl = Number(lv.stop),
          tp1 = Number(lv.target1),
          tp2 = Number(lv.target2);
        const yE = Number.isFinite(e) ? Y(e) : null;
        const ySl = Number.isFinite(sl) ? Y(sl) : null;
        const yTp1 = Number.isFinite(tp1) ? Y(tp1) : null;
        const yTp2 = Number.isFinite(tp2) ? Y(tp2) : null;
        const isLong = signal.sens === 'long' || signal.direction === 'BUY' || signal.direction === 'long';

        // Zones translucides de risque et de gain
        if (yE !== null && ySl !== null) {
          ctx.fillStyle = 'rgba(242, 84, 91, 0.07)';
          ctx.fillRect(0, Math.min(yE, ySl), w, Math.abs(ySl - yE));
        }
        if (yE !== null && yTp1 !== null) {
          ctx.fillStyle = 'rgba(34, 211, 138, 0.07)';
          ctx.fillRect(0, Math.min(yE, yTp1), w, Math.abs(yTp1 - yE));
        }

        // Ligne Stop Loss
        if (ySl !== null && ySl >= 0 && ySl <= h) {
          ctx.strokeStyle = '#f43f5e';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(0, ySl + 0.5);
          ctx.lineTo(w, ySl + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#f43f5e';
          ctx.font = 'bold 10px monospace';
          ctx.fillText(`🛑 STOP LOSS ${sl.toFixed(2)}`, w - 165, ySl - 4);
        }

        // Ligne Entrée
        if (yE !== null && yE >= 0 && yE <= h) {
          ctx.strokeStyle = isLong ? '#38bdf8' : '#fb923c';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 3]);
          ctx.beginPath();
          ctx.moveTo(0, yE + 0.5);
          ctx.lineTo(w, yE + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = isLong ? '#38bdf8' : '#fb923c';
          ctx.font = 'bold 10.5px monospace';
          ctx.fillText(`🎯 ENTRÉE ${isLong ? 'BUY' : 'SELL'} ${e.toFixed(2)}`, w - 185, yE - 4);
        }

        // Ligne TP1
        if (yTp1 !== null && yTp1 >= 0 && yTp1 <= h) {
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 2]);
          ctx.beginPath();
          ctx.moveTo(0, yTp1 + 0.5);
          ctx.lineTo(w, yTp1 + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#10b981';
          ctx.font = 'bold 10px monospace';
          ctx.fillText(`💰 TP1 ${tp1.toFixed(2)}`, w - 145, yTp1 - 4);
        }

        // Ligne TP2
        if (yTp2 !== null && yTp2 >= 0 && yTp2 <= h) {
          ctx.strokeStyle = '#059669';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 4]);
          ctx.beginPath();
          ctx.moveTo(0, yTp2 + 0.5);
          ctx.lineTo(w, yTp2 + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#059669';
          ctx.font = '9.5px monospace';
          ctx.fillText(`🏆 TP2 ${tp2.toFixed(2)}`, w - 145, yTp2 - 4);
        }
      }

      // Zones IA (FVG / OB / zones retournées par /api/chart/ai-annotate)
      const aiZones = Array.isArray(aiAnnotations?.zones) ? aiAnnotations.zones : [];
      for (const z of aiZones.slice(0, 12)) {
        const hi = Number(z?.high ?? z?.top ?? z?.max);
        const lo = Number(z?.low ?? z?.bottom ?? z?.min);
        if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
        const y1 = yDe(Math.max(hi, lo)),
          y2 = yDe(Math.min(hi, lo));
        if (y1 === null || y2 === null) continue;
        const x1 = z.fromTime ? xDe(Math.floor(Number(z.fromTime) / 1000)) ?? 0 : 0;
        const x2 = z.toTime ? xDe(Math.floor(Number(z.toTime) / 1000)) ?? plotW : plotW;
        const isBull = /bull|achat|buy|demand/i.test(String(z.direction || z.bias || z.label || ''));
        ctx.fillStyle = z.color || (isBull ? 'rgba(56,189,248,0.14)' : 'rgba(167,139,250,0.14)');
        ctx.strokeStyle = isBull ? 'rgba(56,189,248,0.65)' : 'rgba(167,139,250,0.65)';
        ctx.lineWidth = 1;
        ctx.fillRect(Math.min(x1, x2), y1, Math.max(12, Math.abs(x2 - x1)), Math.max(2, y2 - y1));
        ctx.strokeRect(Math.min(x1, x2), y1, Math.max(12, Math.abs(x2 - x1)), Math.max(2, y2 - y1));
        ctx.fillStyle = isBull ? '#7dd3fc' : '#c4b5fd';
        ctx.font = 'bold 10px monospace';
        ctx.fillText(String(z.label || z.type || 'Zone IA').slice(0, 28), Math.min(x1, x2) + 4, y1 + 11);
      }

      // Zones réelles du moteur MTF (avec provenance TF + opérateur)
      const engZones = Array.isArray(engineZones) ? engineZones : Array.isArray(rep.engineZones) ? rep.engineZones : [];
      for (const z of engZones.slice(0, 12)) {
        const hi = Number(z?.high),
          lo = Number(z?.low);
        if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
        const y1 = yDe(Math.max(hi, lo)),
          y2 = yDe(Math.min(hi, lo));
        if (y1 === null || y2 === null) continue;
        ctx.fillStyle = 'rgba(250,204,21,0.11)';
        ctx.strokeStyle = 'rgba(250,204,21,0.65)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.fillRect(0, y1, plotW, Math.max(2, y2 - y1));
        ctx.strokeRect(0, y1, plotW, Math.max(2, y2 - y1));
        ctx.setLineDash([]);
        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 10px monospace';
        ctx.fillText(`${z.tf || ''} · ${z.operator || z.role || 'Moteur'}`.trim(), 8, y1 + 11);
      }

      // Tracés manuels persistés (Ligne H, Tendance, Zone, Fib, Mesure, Long/Short)
      const allDrawings = draftDrawing ? [...manualDrawings, draftDrawing] : manualDrawings;
      for (const d of allDrawings) {
        if (!d) continue;
        if (d.type === 'hline' && Number.isFinite(d.p1)) {
          const y = yDe(d.p1);
          if (y === null) continue;
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(plotW, y + 0.5);
          ctx.stroke();
          ctx.fillStyle = '#38bdf8';
          ctx.font = '10px monospace';
          ctx.fillText(d.p1.toFixed(2), 6, y - 4);
        } else if (d.type === 'trend' && Number.isFinite(d.p1) && Number.isFinite(d.p2)) {
          const x1 = xDe(d.t1),
            y1 = yDe(d.p1),
            x2 = xDe(d.t2),
            y2 = yDe(d.p2);
          if ([x1, y1, x2, y2].some(v => v === null)) continue;
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        } else if (d.type === 'zone' && Number.isFinite(d.p1) && Number.isFinite(d.p2)) {
          const x1 = xDe(d.t1),
            y1 = yDe(Math.max(d.p1, d.p2)),
            x2 = xDe(d.t2),
            y2 = yDe(Math.min(d.p1, d.p2));
          if ([x1, y1, x2, y2].some(v => v === null)) continue;
          ctx.fillStyle = 'rgba(56,189,248,0.16)';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.2;
          ctx.fillRect(Math.min(x1, x2), y1, Math.abs(x2 - x1), Math.max(2, y2 - y1));
          ctx.strokeRect(Math.min(x1, x2), y1, Math.abs(x2 - x1), Math.max(2, y2 - y1));
        } else if (d.type === 'fib' && Number.isFinite(d.p1) && Number.isFinite(d.p2)) {
          const x1 = xDe(d.t1),
            x2 = xDe(d.t2);
          if (x1 === null || x2 === null) continue;
          const left = Math.min(x1, x2),
            right = Math.max(x1, x2, left + 40);
          for (const ratio of [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
            const p = d.p1 + (d.p2 - d.p1) * ratio;
            const y = yDe(p);
            if (y === null) continue;
            ctx.strokeStyle = ratio === 0.618 || ratio === 0.5 ? '#f59e0b' : 'rgba(148,163,184,0.65)';
            ctx.lineWidth = ratio === 0.618 || ratio === 0.5 ? 1.4 : 1;
            ctx.beginPath();
            ctx.moveTo(left, y + 0.5);
            ctx.lineTo(right, y + 0.5);
            ctx.stroke();
            ctx.fillStyle = '#cbd5e1';
            ctx.font = '10px monospace';
            ctx.fillText(`${ratio.toFixed(3)} (${p.toFixed(2)})`, left + 4, y - 3);
          }
        } else if (d.type === 'measure' && Number.isFinite(d.p1) && Number.isFinite(d.p2)) {
          const x1 = xDe(d.t1),
            y1 = yDe(d.p1),
            x2 = xDe(d.t2),
            y2 = yDe(d.p2);
          if ([x1, y1, x2, y2].some(v => v === null)) continue;
          const dp = d.p2 - d.p1,
            pct = d.p1 ? dp / d.p1 * 100 : 0;
          ctx.fillStyle = dp >= 0 ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)';
          ctx.strokeStyle = dp >= 0 ? '#10b981' : '#ef4444';
          ctx.lineWidth = 1.2;
          ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.max(2, Math.abs(y2 - y1)));
          ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.max(2, Math.abs(y2 - y1)));
          ctx.fillStyle = '#f8fafc';
          ctx.font = 'bold 10.5px monospace';
          ctx.fillText(`${dp >= 0 ? '+' : ''}${dp.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`, Math.min(x1, x2) + 4, Math.min(y1, y2) + 13);
        } else if ((d.type === 'long' || d.type === 'short') && Number.isFinite(d.p1) && Number.isFinite(d.p2)) {
          const isLong = d.type === 'long';
          const entry = d.p1,
            sl = d.p2;
          const risk = Math.abs(entry - sl);
          if (risk <= 0) continue;
          const tp = Number.isFinite(d.tp) ? d.tp : isLong ? entry + risk * 2 : entry - risk * 2;
          const x1 = xDe(d.t1),
            x2 = Math.max(xDe(d.t2) ?? x1 + 80, (x1 ?? 0) + 60);
          const yE = yDe(entry),
            ySL = yDe(sl),
            yTP = yDe(tp);
          if ([x1, yE, ySL, yTP].some(v => v === null)) continue;
          const rr = Math.abs(tp - entry) / risk;
          // Profit zone
          ctx.fillStyle = 'rgba(16,185,129,0.18)';
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = 1.2;
          ctx.fillRect(x1, Math.min(yE, yTP), Math.abs(x2 - x1), Math.max(2, Math.abs(yTP - yE)));
          ctx.strokeRect(x1, Math.min(yE, yTP), Math.abs(x2 - x1), Math.max(2, Math.abs(yTP - yE)));
          // Risk zone
          ctx.fillStyle = 'rgba(239,68,68,0.18)';
          ctx.strokeStyle = '#ef4444';
          ctx.fillRect(x1, Math.min(yE, ySL), Math.abs(x2 - x1), Math.max(2, Math.abs(ySL - yE)));
          ctx.strokeRect(x1, Math.min(yE, ySL), Math.abs(x2 - x1), Math.max(2, Math.abs(ySL - yE)));
          ctx.fillStyle = '#f8fafc';
          ctx.font = 'bold 10.5px monospace';
          ctx.fillText(`${isLong ? 'LONG' : 'SHORT'} · R:R ${rr.toFixed(2)} · TP ${tp.toFixed(2)} / SL ${sl.toFixed(2)}`, x1 + 4, Math.min(yE, yTP) + 12);
        }
      }

      // Ligne verticale de synchronisation Multi-UT
      if (Number.isFinite(syncTime)) {
        const sx = xDe(syncTime);
        if (sx !== null && sx >= 0 && sx <= plotW) {
          ctx.strokeStyle = 'rgba(56,189,248,0.75)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(sx + 0.5, 0);
          ctx.lineTo(sx + 0.5, plotH);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // On ne declenche un rendu que si le compte change : redessiner au zoom ne
      // doit pas provoquer une cascade de rendus React.
      ctx.restore();
      const cle = Object.entries(compte).filter(([key]) => key !== 'labels').map(([, value]) => value).join('-');
      if (api.current.cleZones !== cle) {
        api.current.cleZones = cle;
        setZonesTracees(compte);
      }
    };
    api.current.dessiner = dessiner;
    dessiner();
    // Redessin à chaque déplacement, zoom (temps ET axe vertical des prix) ou redimensionnement.
    let rafSync = 0;
    const scheduleDessiner = () => {
      if (rafSync) return;
      rafSync = requestAnimationFrame(() => {
        rafSync = 0;
        dessiner();
      });
    };
    const onRangeChange = r => {
      if (r && Number.isFinite(r.from) && r.from < 5 && typeof onNeedMoreHistory === 'function') {
        onNeedMoreHistory();
      }
    };
    try {
      chart.timeScale().subscribeVisibleLogicalRangeChange(dessiner);
    } catch (e) {}
    try {
      chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange);
    } catch (e) {}
    const boxEl = boxRef.current;
    if (boxEl) {
      boxEl.addEventListener('wheel', scheduleDessiner, {
        passive: true
      });
      boxEl.addEventListener('pointermove', scheduleDessiner, {
        passive: true
      });
      boxEl.addEventListener('pointerup', scheduleDessiner, {
        passive: true
      });
    }
    const ro = new ResizeObserver(dessiner);
    ro.observe(cvs);
    const t1 = setTimeout(dessiner, 120);
    const t2 = setTimeout(dessiner, 700);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      ro.disconnect();
      if (rafSync) cancelAnimationFrame(rafSync);
      if (boxEl) {
        boxEl.removeEventListener('wheel', scheduleDessiner);
        boxEl.removeEventListener('pointermove', scheduleDessiner);
        boxEl.removeEventListener('pointerup', scheduleDessiner);
      }
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(dessiner);
      } catch (e) {}
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeChange);
      } catch (e) {}
      api.current.dessiner = null;
    };
  }, [candles, report, levels, signal, symbol, tf, provider, libPrete, autoDraw, utLabel, calques.zones, calques.structure, calques.sweeps, calques.niveaux, calques.orderflow, calques.tpo, tpoProfile, calques.geometry, crtProjection, aiAnnotations, engineZones, manualDrawings, draftDrawing, syncTime]);
  const reset = () => {
    try {
      api.current.chart.timeScale().fitContent();
    } catch (e) {}
  };
  const coordToPoint = ev => {
    const cvs = overlayRef.current,
      {
        chart,
        series
      } = api.current;
    if (!cvs || !chart || !series) return null;
    const rect = cvs.getBoundingClientRect();
    const x = ev.clientX - rect.left,
      y = ev.clientY - rect.top;
    const p = series.coordinateToPrice(y);
    let t = chart.timeScale().coordinateToTime(x);
    if (t && typeof t === 'object' && Number.isFinite(t.year)) t = Math.floor(Date.UTC(t.year, t.month - 1, t.day) / 1000);
    if (!Number.isFinite(p) || !Number.isFinite(t)) return null;
    return {
      t,
      p
    };
  };
  const onCanvasMouseDown = ev => {
    if (drawTool === 'none') return;
    const pt = coordToPoint(ev);
    if (!pt) return;
    if (drawTool === 'hline') {
      setManualDrawings(prev => [...prev, {
        id: Date.now(),
        type: 'hline',
        p1: pt.p
      }]);
      setDrawTool('none');
    } else {
      setDraftDrawing({
        id: Date.now(),
        type: drawTool,
        t1: pt.t,
        p1: pt.p,
        t2: pt.t,
        p2: pt.p
      });
    }
  };
  const onCanvasMouseMove = ev => {
    if (!draftDrawing) return;
    const pt = coordToPoint(ev);
    if (pt) setDraftDrawing(prev => prev ? {
      ...prev,
      t2: pt.t,
      p2: pt.p
    } : null);
  };
  const onCanvasMouseUp = () => {
    if (!draftDrawing) return;
    setManualDrawings(prev => [...prev, draftDrawing]);
    setDraftDrawing(null);
    setDrawTool('none');
  };
  const lastPositionDrawing = [...manualDrawings].reverse().find(d => d && (d.type === 'long' || d.type === 'short') && Number.isFinite(d.p1) && Number.isFinite(d.p2) && Math.abs(d.p1 - d.p2) > 0);
  const lastPosOrder = lastPositionDrawing ? (() => {
    const isLong = lastPositionDrawing.type === 'long';
    const entry = lastPositionDrawing.p1,
      sl = lastPositionDrawing.p2,
      risk = Math.abs(entry - sl);
    const tp = isLong ? entry + risk * 2 : entry - risk * 2;
    return {
      direction: isLong ? 'BUY' : 'SELL',
      entry: +entry.toFixed(4),
      stop: +sl.toFixed(4),
      target1: +tp.toFixed(4),
      rr: +(Math.abs(tp - entry) / risk).toFixed(2)
    };
  })() : null;
  return /*#__PURE__*/React.createElement("div", {
    className: "workspace-chart"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
      marginBottom: 6,
      fontSize: 11.5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, "Outils :"), [['none', 'Curseur'], ['hline', 'Ligne H'], ['trend', 'Tendance'], ['zone', 'Zone'], ['fib', 'Fib'], ['measure', 'Mesure'], ['long', 'Pos. Long'], ['short', 'Pos. Short']].map(([id, lbl]) => /*#__PURE__*/React.createElement("button", {
    key: id,
    type: "button",
    className: `btn ghost sm${drawTool === id ? ' active' : ''}`,
    style: drawTool === id ? {
      borderColor: '#38bdf8',
      color: '#38bdf8'
    } : undefined,
    onClick: () => {
      setDraftDrawing(null);
      setDrawTool(id);
    }
  }, lbl)), manualDrawings.length > 0 && /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    onClick: () => setManualDrawings(prev => prev.slice(0, -1))
  }, "Annuler"), manualDrawings.length > 0 && /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    onClick: () => setManualDrawings([])
  }, "Effacer (", manualDrawings.length, ")"), lastPosOrder && typeof onCreateOrder === 'function' && /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn sm",
    style: {
      background: 'rgba(16,185,129,.18)',
      borderColor: '#10b981',
      color: '#34d399'
    },
    onClick: () => onCreateOrder(lastPosOrder)
  }, "Passer ordre ", lastPosOrder.direction, " (R:R ", lastPosOrder.rr, ")"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)',
      marginLeft: 6
    }
  }, "Ind. :"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `btn ghost sm${indSma50 ? ' active' : ''}`,
    style: indSma50 ? {
      borderColor: '#a78bfa',
      color: '#c4b5fd'
    } : undefined,
    onClick: () => setIndSma50(v => !v)
  }, "SMA 50"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `btn ghost sm${indEma200 ? ' active' : ''}`,
    style: indEma200 ? {
      borderColor: '#f472b6',
      color: '#f9a8d4'
    } : undefined,
    onClick: () => setIndEma200(v => !v)
  }, "EMA 200"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `btn ghost sm${indBb ? ' active' : ''}`,
    style: indBb ? {
      borderColor: '#38bdf8',
      color: '#7dd3fc'
    } : undefined,
    onClick: () => setIndBb(v => !v)
  }, "BB 20")), /*#__PURE__*/React.createElement("div", {
    className: "chart-mobile",
    style: {
      position: 'relative'
    }
  }, /*#__PURE__*/React.createElement("div", {
    ref: boxRef,
    className: "chart-mobile",
    style: {
      width: '100%',
      height,
      borderRadius: 10,
      overflow: 'hidden'
    }
  }), /*#__PURE__*/React.createElement("canvas", {
    ref: overlayRef,
    "data-testid": "chart-overlay-canvas",
    style: {
      position: 'absolute',
      inset: 0,
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      borderRadius: 10,
      zIndex: 3
    }
  }), drawTool !== 'none' && /*#__PURE__*/React.createElement("div", {
    onMouseDown: onCanvasMouseDown,
    onMouseMove: onCanvasMouseMove,
    onMouseUp: onCanvasMouseUp,
    style: {
      position: 'absolute',
      inset: 0,
      width: '100%',
      height: '100%',
      pointerEvents: 'auto',
      cursor: 'crosshair',
      borderRadius: 10,
      zIndex: 4
    }
  }), libMissing && /*#__PURE__*/React.createElement("div", {
    style: {
      position: 'absolute',
      inset: 0,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      textAlign: 'center',
      background: 'rgba(8,12,20,.92)',
      borderRadius: 10,
      fontSize: 13,
      color: '#fbbf24'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      fontSize: 20
    }
  }), /*#__PURE__*/React.createElement("b", null, "Biblioth\xE8que de graphique non charg\xE9e"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)',
      maxWidth: 380
    }
  }, "La page vient d'une version en cache. Rechargez-la en for\xE7ant :", /*#__PURE__*/React.createElement("b", null, " Ctrl + Maj + R"), " (ou Ctrl + F5).")), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: reset,
    title: "Revenir au prix actuel",
    style: {
      position: 'absolute',
      top: 8,
      right: 92,
      zIndex: 5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-crosshairs"
  }))), /*#__PURE__*/React.createElement("div", {
    className: "workspace-chart-legend",
    "aria-label": "L\xE9gende des trac\xE9s"
  }, /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("b", null, utLabel), " \xB7 zones trac\xE9es :"), candles?.length > 0 && zonesTracees && [['S/R', zonesTracees.sr, '#2dd4bf'], ['Offre / demande', zonesTracees.sd, '#56D4AA'], ['OB', zonesTracees.ob, '#FF8C8F'], ['FVG', zonesTracees.fvg, '#88BFFC'], ['Liquidité', zonesTracees.liq, '#F2C36F'], ['Balayages', zonesTracees.sweep, '#c084fc'], ['Triangles', zonesTracees.triangle, '#88BFFC'], ['Trendlines', zonesTracees.trend, '#7dd3fc'], ['Fibonacci', zonesTracees.fib, '#d6a64f'], ['Golden Zone', zonesTracees.golden, '#d6a64f'], ['OTE', zonesTracees.ote, '#facc15'], ['CRT', zonesTracees.crt, '#a78bfa'], ['TPO', zonesTracees.tpo, '#22d3ee']].map(([label, count, color]) => /*#__PURE__*/React.createElement("span", {
    key: label
  }, /*#__PURE__*/React.createElement("i", {
    style: {
      background: color
    },
    "aria-hidden": "true"
  }), label, " ", /*#__PURE__*/React.createElement("b", null, count))), (!candles?.length || !zonesTracees) && /*#__PURE__*/React.createElement("span", null, "Trac\xE9s non calcul\xE9s")));
}

/* ══════════════════════════════════════════════════════════════════════════
   TERMINAL 5TRADE — écran Direct
   3 niveaux, dans cet ordre : MARKET INTELLIGENCE → STRATEGY INTELLIGENCE
   → DECISION ENGINE. L'utilisateur lit d'abord la DÉCISION, puis les
   stratégies, puis les raisons.

   Règle absolue : aucun chiffre inventé. Tout vient du moteur (DecisionEngine,
   Signals, Playbooks, Preuves) ou est marqué « indisponible ».
   ══════════════════════════════════════════════════════════════════════════ */

// Palette sémantique unique du terminal (vert achat, rouge vente, ambre
// attente, gris inactif, bleu information). Aucune autre couleur.
const TT = {
  ok: '#10b981',
  bad: '#ef4444',
  warn: '#f59e0b',
  neu: '#94a3b8',
  info: '#3b82f6',
  okBg: 'rgba(16,185,129,.12)',
  badBg: 'rgba(239,68,68,.12)',
  warnBg: 'rgba(245,158,11,.12)',
  neuBg: 'rgba(148,163,184,.10)',
  infoBg: 'rgba(59,130,246,.12)',
  line: 'rgba(27,36,51,.85)'
};
const TT_TONE = {
  ok: {
    c: TT.ok,
    bg: TT.okBg
  },
  bad: {
    c: TT.bad,
    bg: TT.badBg
  },
  warn: {
    c: TT.warn,
    bg: TT.warnBg
  },
  neu: {
    c: TT.neu,
    bg: TT.neuBg
  },
  info: {
    c: TT.info,
    bg: TT.infoBg
  }
};

/** Prix : 5 décimales sous 1000 (FX), 2 au-dessus (indices, crypto). */
const ttFmt = p => {
  const n = Number(p);
  if (p === null || p === undefined || !Number.isFinite(n)) return '—';
  return n >= 1000 ? n.toLocaleString('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }) : n.toFixed(5);
};
const ttHeure = t => {
  if (!t) return '—';
  try {
    return new Date(t).toLocaleTimeString('fr-FR');
  } catch {
    return '—';
  }
};
const ttAge = ms => {
  if (ms === null || ms === undefined) return '—';
  if (ms < 60000) return Math.round(ms / 1000) + ' s';
  if (ms < 3600000) return Math.round(ms / 60000) + ' min';
  return Math.round(ms / 3600000) + ' h';
};
function TtLabel({
  children,
  style
}) {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10.5,
      fontWeight: 700,
      letterSpacing: '.09em',
      textTransform: 'uppercase',
      color: 'var(--dim)',
      ...style
    }
  }, children);
}
function TtPill({
  tone = 'neu',
  children,
  title,
  style
}) {
  const t = TT_TONE[tone] || TT_TONE.neu;
  return /*#__PURE__*/React.createElement("span", {
    title: title,
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      fontSize: 10.5,
      fontWeight: 700,
      letterSpacing: '.04em',
      padding: '3px 9px',
      borderRadius: 6,
      background: t.bg,
      color: t.c,
      whiteSpace: 'nowrap',
      ...style
    }
  }, children);
}

// ── Indicateur de synchronisation ─────────────────────────────────────────
function LiveStatusIndicator({
  live,
  offline,
  ticks,
  lastUpdate,
  onRefresh,
  busy
}) {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement(TtPill, {
    tone: live && !offline ? 'ok' : 'warn'
  }, live && !offline && /*#__PURE__*/React.createElement("span", {
    className: "dot-live",
    style: {
      width: 6,
      height: 6
    }
  }), offline ? 'HORS LIGNE' : live ? 'FLUX CONNECTÉ' : 'FLUX NON CONNECTÉ'), offline && /*#__PURE__*/React.createElement(TtPill, {
    tone: "warn",
    title: "R\xE9seau absent : bougies servies du cache local."
  }, "CACHE"), lastUpdate && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      fontVariantNumeric: 'tabular-nums'
    }
  }, ticks, " maj \xB7 ", ttHeure(lastUpdate)), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: onRefresh,
    disabled: busy,
    title: "Recharger les donn\xE9es du march\xE9",
    style: {
      padding: '5px 9px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${busy ? 'fa-spinner fa-spin' : 'fa-rotate'}`
  })));
}

// ── Horloge locale dynamique (fuseau utilisateur) ─────────────────────────
function HorlogeLocale() {
  const tz = React.useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);
  const shortTz = React.useMemo(() => {
    const parts = String(tz).split('/');
    return (parts[parts.length - 1] || tz).replace(/_/g, ' ');
  }, [tz]);
  const [heure, setHeure] = React.useState(() => {
    try {
      return new Date().toLocaleTimeString('fr-FR', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return new Date().toLocaleTimeString('fr-FR');
    }
  });
  React.useEffect(() => {
    const t = setInterval(() => {
      try {
        setHeure(new Date().toLocaleTimeString('fr-FR', {
          timeZone: tz,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit'
        }));
      } catch {}
    }, 1000);
    return () => clearInterval(t);
  }, [tz]);
  return /*#__PURE__*/React.createElement("span", {
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      fontSize: 11,
      color: '#38bdf8',
      background: 'rgba(56,189,248,0.12)',
      border: '1px solid rgba(56,189,248,0.3)',
      padding: '3px 8px',
      borderRadius: 6,
      fontWeight: 700,
      fontVariantNumeric: 'tabular-nums'
    },
    title: `Heure locale (${tz})`
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-clock",
    style: {
      fontSize: 10
    }
  }), heure, " ", shortTz);
}

// ── Âge de la dernière cotation / latence en secondes ─────────────────────
function LatenceCotation({
  lastUpdate,
  live
}) {
  const [ageSec, setAgeSec] = React.useState(0);
  React.useEffect(() => {
    const update = () => {
      if (!lastUpdate) {
        setAgeSec(null);
        return;
      }
      const diff = Math.max(0, Math.round((Date.now() - new Date(lastUpdate).getTime()) / 1000));
      setAgeSec(diff);
    };
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [lastUpdate]);
  if (ageSec === null) return null;
  const tone = !live || ageSec > 30 ? 'bad' : ageSec > 10 ? 'warn' : 'ok';
  const color = tone === 'ok' ? '#10b981' : tone === 'warn' ? '#f59e0b' : '#ef4444';
  const bg = tone === 'ok' ? 'rgba(16,185,129,0.12)' : tone === 'warn' ? 'rgba(245,158,11,0.12)' : 'rgba(239,68,68,0.12)';
  const border = tone === 'ok' ? 'rgba(16,185,129,0.3)' : tone === 'warn' ? 'rgba(245,158,11,0.3)' : 'rgba(239,68,68,0.3)';
  return /*#__PURE__*/React.createElement("span", {
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      fontSize: 11,
      color,
      background: bg,
      border: `1px solid ${border}`,
      padding: '3px 8px',
      borderRadius: 6,
      fontWeight: 700,
      fontVariantNumeric: 'tabular-nums'
    },
    title: live ? `Âge de la dernière cotation : ${ageSec} s` : 'Flux interrompu / coupure détectée'
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${live ? ageSec > 15 ? 'fa-triangle-exclamation' : 'fa-satellite-dish' : 'fa-circle-xmark'}`,
    style: {
      fontSize: 10
    }
  }), live ? ageSec === 0 ? 'Flux <1s' : `Flux ${ageSec}s` : 'Flux coupé');
}

// ── Statut de la session métaux (XAUUSD / spot gold) ───────────────────────
function SessionMarcheMetaux({
  symbol
}) {
  const [result, setResult] = React.useState(null);
  React.useEffect(() => {
    let actif = true,
      busy = false;
    setResult(null);
    const refresh = async () => {
      if (busy || !actif) return;
      busy = true;
      try {
        const response = await api('/market/session-status?symbol=' + encodeURIComponent(symbol));
        const d = await response.json();
        if (actif) setResult(response.ok && d.success && d.symbol === symbol ? d : null);
      } catch {
        if (actif) setResult(null);
      } finally {
        busy = false;
      }
    };
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      actif = false;
      clearInterval(timer);
    };
  }, [symbol]);
  const data = result?.symbol === symbol ? result : null;
  const session = data?.session;
  const news = data?.news;
  const known = session?.horaireConnu === true;
  const label = !known ? 'Session non vérifiée' : session.statut === 'pre_fermeture' ? 'Pré-fermeture théorique' : session.ouvert ? 'Ouverture théorique' : 'Fermeture théorique';
  const newsLabel = news?.applicable === false ? 'Macro : non applicable' : news?.verifie !== true ? 'Macro : non vérifiée' : news.bloque ? 'Macro : blocage' : 'Macro : vérifiée';
  return React.createElement(React.Fragment, null, React.createElement(TtPill, {
    tone: known ? session.ouvert ? 'info' : 'bad' : 'warn',
    title: session?.raison || 'Horaires courtier non confirmés'
  }, label), React.createElement(TtPill, {
    tone: news?.applicable === false ? 'neu' : news?.verifie !== true ? 'warn' : news.bloque ? 'bad' : 'ok',
    title: news?.detail || 'Calendrier non vérifié'
  }, newsLabel));
}

// ── NIVEAU 03 : Live Decision Center — l'état global, en un coup d'œil ────
function LiveDecisionCenter({
  decision,
  sse,
  price,
  at,
  symbol,
  tf,
  providerLabel,
  confluence
}) {
  // Le verdict vient du DecisionEngine (/api/decision) ; le flux SSE sert de
  // repli immédiat. Les deux sortent du MÊME moteur — jamais deux calculs.
  const src = decision || sse || null;
  // « confirmé » a DEUX sens dans ce dépôt et il ne faut pas les confondre :
  //   • le verdict du direct dit « les règles R1–R8 sont d'accord » ;
  //   • la décision dit « ce signal est exécutable après tous les filtres ».
  // Seule la seconde autorise le mot CONFIRMÉ. Mesuré au banc de divergence :
  // 4 séries sur 16 affichaient « confirmé » sans rien d'exécutable derrière.
  const vientDUneDecision = !!(src && src.decision);
  const refusRisque = !!(src && src.risque && src.risque.consulte && src.risque.ok === false);
  const etatBrut = vientDUneDecision && refusRisque && src.decision === 'ATTENTE' ? 'ATTENTE_RISQUE' : vientDUneDecision ? src.decision : src && src.status === 'confirme' ? src.direction === 'BUY' ? 'ACHAT_REGLES' : 'VENTE_REGLES' : null;
  const ETATS = {
    ACHAT: {
      label: 'ACHAT CONFIRMÉ',
      tone: 'ok',
      ico: 'fa-arrow-trend-up',
      sous: 'Signal d\'achat validé par toutes les règles obligatoires.'
    },
    VENTE: {
      label: 'VENTE CONFIRMÉE',
      tone: 'bad',
      ico: 'fa-arrow-trend-down',
      sous: 'Signal de vente validé par toutes les règles obligatoires.'
    },
    // Accord des règles SEUL : ce n'est pas une entrée, et le dire autrement est
    // la faute la plus coûteuse qu'un terminal puisse commettre.
    ACHAT_REGLES: {
      label: 'RÈGLES ALIGNÉES — ACHAT',
      tone: 'warn',
      ico: 'fa-circle-check',
      sous: 'Les règles d\'achat sont d\'accord. Ce n\'est pas une entrée exécutable : l\'arbitrage n\'a pas conclu.'
    },
    VENTE_REGLES: {
      label: 'RÈGLES ALIGNÉES — VENTE',
      tone: 'warn',
      ico: 'fa-circle-check',
      sous: 'Les règles de vente sont d\'accord. Ce n\'est pas une entrée exécutable : l\'arbitrage n\'a pas conclu.'
    },
    ATTENTE: {
      label: 'ATTENTE',
      tone: 'warn',
      ico: 'fa-hourglass-half',
      sous: 'Signaux contradictoires : le moteur n\'arbitre pas à ta place.'
    },
    // Le setup est bon, le COMPTE ne suit pas. Ce n'est pas la même chose qu'une
    // attente technique, et les confondre ferait chercher la cause au mauvais endroit.
    ATTENTE_RISQUE: {
      label: 'ATTENTE — RISQUE REFUSÉ',
      tone: 'bad',
      ico: 'fa-shield-halved',
      sous: 'Le setup est valide, mais les plafonds du compte interdisent cette prise.'
    },
    NO_TRADE: {
      label: 'NO TRADE',
      tone: 'neu',
      ico: 'fa-ban',
      sous: 'Aucun signal exécutable après tous les filtres.'
    }
  };
  const etat = ETATS[etatBrut] || {
    label: 'ANALYSE…',
    tone: 'info',
    ico: 'fa-satellite-dish',
    sous: 'Le moteur évalue le marché…'
  };
  const tone = TT_TONE[etat.tone];

  // Métriques — uniquement quand le moteur les fournit réellement.
  const conf = confluence && confluence.confluence ? confluence.confluence : null;
  const trace = src && src.trace ? src.trace : null;
  const nbUnites = conf && Array.isArray(conf.detail) ? conf.detail.length : null;
  const biais = src && src.biais || trace && trace.arbitrage && trace.arbitrage.biais || null;
  const validation = trace && trace.validation ? trace.validation : null;
  const detection = trace && trace.detection ? trace.detection : null;
  const execution = trace && trace.execution ? trace.execution : null;

  // Aucun « undefined » à l'écran : on lit le compteur du moteur s'il existe,
  // sinon on recompte `details`, sinon on affiche « — ».
  const nb = x => Number.isFinite(x) ? x : null;
  const compte = (niveau, champ, total) => {
    const n = nb(niveau && niveau[champ]);
    const t = nb(niveau && niveau.total) ?? nb(total);
    return n === null || t === null ? '—' : `${n} / ${t}`;
  };
  const metres = [{
    k: 'Biais directionnel',
    v: biais ? biais.toUpperCase() : '—',
    tone: biais === 'haussier' ? 'ok' : biais === 'baissier' ? 'bad' : biais === 'partagé' ? 'warn' : 'neu'
  }, {
    k: 'Confirmation MTF',
    v: conf ? `${conf.nbAlignes} / ${nbUnites || '—'} unités` : compte(trace && trace.confirmation, 'confirmes', detection ? (detection.details || []).length : null),
    tone: conf ? conf.aligne ? 'ok' : 'warn' : 'neu'
  }, {
    k: 'Conditions validées',
    v: compte(validation, 'valides', detection ? (detection.details || []).length : null),
    tone: validation && validation.bloques > 0 ? 'warn' : validation ? 'ok' : 'neu'
  }, {
    k: 'Entrée exécutable',
    v: execution ? execution.executables > 0 ? 'OUI' : 'NON' : '—',
    tone: execution ? execution.executables > 0 ? 'ok' : 'neu' : 'neu'
  }];
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 0,
      marginBottom: 12,
      overflow: 'hidden',
      borderColor: tone.c + '66'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '16px 18px',
      background: tone.bg,
      borderBottom: `1px solid ${tone.c}33`
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement(TtLabel, {
    style: {
      color: tone.c,
      margin: 0
    }
  }, "D\xE9cision du moteur"), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, providerLabel || symbol, " \xB7 ", tf)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 14,
      marginTop: 6,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${etat.ico}`,
    style: {
      fontSize: 30,
      color: tone.c
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      minWidth: 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 26,
      fontWeight: 900,
      letterSpacing: '-.02em',
      color: tone.c,
      lineHeight: 1.1
    }
  }, etat.label), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)',
      marginTop: 3,
      lineHeight: 1.5
    }
  }, src && src.raison || etat.sous), src && src.risque && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      marginTop: 5,
      lineHeight: 1.45,
      color: src.risque.ok === false ? '#fca5a5' : src.risque.consulte ? '#6ee7b7' : 'var(--dim)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${src.risque.ok === false ? 'fa-shield-halved' : src.risque.consulte ? 'fa-check-double' : 'fa-circle-question'}`,
    style: {
      marginRight: 6
    }
  }), src.risque.ok === false ? /*#__PURE__*/React.createElement(React.Fragment, null, "Risque : refus\xE9 \u2014 ", (src.risque.refus || []).join(' · ')) : src.risque.consulte ? /*#__PURE__*/React.createElement(React.Fragment, null, "Risque : plafonds du compte respect\xE9s pour cette prise") : /*#__PURE__*/React.createElement(React.Fragment, null, "Risque : ", /*#__PURE__*/React.createElement("b", null, "non v\xE9rifi\xE9"), " \u2014 ", src.risque.motif || "aucun état de compte n'a été fourni à la décision"))), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: 'right'
    }
  }, /*#__PURE__*/React.createElement(TtLabel, null, "Prix actuel"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 28,
      fontWeight: 800,
      fontVariantNumeric: 'tabular-nums',
      letterSpacing: '-.02em',
      color: 'var(--txt)'
    }
  }, ttFmt(price)), at && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)'
    }
  }, ttHeure(at))))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit,minmax(135px,1fr))'
    }
  }, metres.map((m, i) => {
    const t = TT_TONE[m.tone] || TT_TONE.neu;
    return /*#__PURE__*/React.createElement("div", {
      key: m.k,
      style: {
        padding: '11px 14px',
        borderTop: '1px solid ' + TT.line,
        borderRight: i < metres.length - 1 ? '1px solid ' + TT.line : 'none'
      }
    }, /*#__PURE__*/React.createElement(TtLabel, null, m.k), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 16,
        fontWeight: 800,
        marginTop: 3,
        color: t.c,
        fontVariantNumeric: 'tabular-nums'
      }
    }, m.v));
  })));
}

// ── Trade Setup — seulement quand les niveaux sont réellement calculables ──
/* Compteur d'attente : une analyse prend 6 à 20 s (alignement multi-unités +
   décision). Un spinner muet laisse croire à un blocage ; un compteur montre
   que ça avance. */
function TempsAnalyse({
  depuis
}) {
  const [s, setS] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => setS(Math.round((Date.now() - (depuis || Date.now())) / 1000)), 1000);
    return () => clearInterval(t);
  }, [depuis]);
  return /*#__PURE__*/React.createElement("span", {
    style: {
      fontVariantNumeric: 'tabular-nums'
    }
  }, " (", s, " s)");
}
function TradeSetupCard({
  signal,
  decision,
  sens,
  onToJournal,
  symbol,
  tf,
  provider,
  providerLabel
}) {
  const [copie, setCopie] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const simulationLock = useRef(false);
  const [demoStatus, setDemoStatus] = useState('');
  const [derivTradeMsg, setDerivTradeMsg] = useState('');
  const [stake, setStake] = useState(10);
  const [durationVal, setDurationVal] = useState(5);
  const [optionsDeriv, setOptionsDeriv] = useState(false);
  const lv = signal && signal.levels ? signal.levels : null;
  const prixValide = x => x != null && x !== '' && Number.isFinite(Number(x)) && Number(x) > 0;
  const long = signal?.sens === 'long' || signal?.direction === 'BUY' || signal?.direction === 'long';
  const short = signal?.sens === 'short' || signal?.direction === 'SELL' || signal?.direction === 'short';
  const ok = lv && [lv.entry, lv.stop, lv.target1, lv.target2].every(prixValide) && (long && !short && +lv.stop < +lv.entry && +lv.entry < +lv.target1 && +lv.target1 < +lv.target2 || short && !long && +lv.stop > +lv.entry && +lv.entry > +lv.target1 && +lv.target1 > +lv.target2);
  const autoriseSimulation = !!(ok && signal?.id && decision?.signal?.id === signal.id && decision.risque?.ok === true && (long ? decision.decision === 'ACHAT' : decision.decision === 'VENTE') && decision.signauxRetenus?.some(x => x.id === signal.id && x.executable === true));
  if (!ok) {
    const enCours = !decision;
    const motifMoteur = decision ? signal && signal.levels ? 'Niveaux incomplets ou incohérents' : decision.raison || decision.decision || 'aucun setup exécutable' : null;
    return /*#__PURE__*/React.createElement("div", {
      className: "panel",
      style: {
        padding: '14px 16px',
        marginBottom: 12,
        background: 'rgba(15,23,42,.6)',
        borderColor: 'rgba(148,163,184,.25)',
        borderRadius: 10
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 10
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: `fas ${enCours ? 'fa-spinner fa-spin' : 'fa-shield-halved'}`,
      style: {
        fontSize: 16,
        color: enCours ? '#38bdf8' : '#94a3b8'
      }
    }), /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 12.5,
        fontWeight: 700,
        color: '#e2e8f0'
      }
    }, enCours ? 'Analyse du marché en cours…' : 'Aucun setup exécutable chiffré', enCours && /*#__PURE__*/React.createElement(TempsAnalyse, {
      depuis: window.__debutAnalyse
    })), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: '#94a3b8',
        marginTop: 2
      }
    }, enCours ? 'Le moteur évalue les bougies et structures institutionnelles…' : `Motif : ${motifMoteur}. Les quatre niveaux (entrée, SL, TP1, TP2) doivent être présents et ordonnés.`))));
  }
  const achat = signal.sens === 'long' || sens === 'BUY' || signal.direction === 'BUY' || signal.direction === 'long';
  const col = achat ? '#10b981' : '#f43f5e';
  const bgCol = achat ? 'rgba(16,185,129,.12)' : 'rgba(244,63,94,.12)';
  const bordCol = achat ? 'rgba(16,185,129,.4)' : 'rgba(244,63,94,.4)';
  const distSL = Math.abs(Number(lv.entry) - Number(lv.stop));
  const distTP1 = Number.isFinite(Number(lv.target1)) ? Math.abs(Number(lv.target1) - Number(lv.entry)) : null;
  const distTP2 = Number.isFinite(Number(lv.target2)) ? Math.abs(Number(lv.target2) - Number(lv.entry)) : null;
  const rr = distTP1 && distSL > 0 ? distTP1 / distSL : null;
  const tp3 = prixValide(lv.target3) && (achat ? +lv.target3 > +lv.target2 : +lv.target3 < +lv.target2) ? +lv.target3 : null;
  const cardNiveau = (titre, valeur, sousTitre, couleur, badge) => /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(15,23,42,.65)',
      border: `1px solid ${couleur ? couleur + '44' : 'rgba(148,163,184,.15)'}`,
      borderRadius: 8,
      padding: '10px 12px',
      minWidth: 120
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 3
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10,
      fontWeight: 800,
      textTransform: 'uppercase',
      letterSpacing: '.05em',
      color: '#94a3b8'
    }
  }, titre), badge && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 9,
      fontWeight: 700,
      padding: '1px 5px',
      borderRadius: 4,
      background: couleur + '22',
      color: couleur
    }
  }, badge)), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 16,
      fontWeight: 900,
      color: couleur || '#f8fafc',
      fontVariantNumeric: 'tabular-nums',
      letterSpacing: '-.02em'
    }
  }, valeur), sousTitre && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10.5,
      color: '#94a3b8',
      marginTop: 2,
      fontVariantNumeric: 'tabular-nums'
    }
  }, sousTitre));
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 0,
      marginBottom: 12,
      overflow: 'hidden',
      borderColor: bordCol,
      borderRadius: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '14px 16px',
      background: bgCol,
      borderBottom: `1px solid ${bordCol}`,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      width: 38,
      height: 38,
      borderRadius: 8,
      background: col,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: '#fff',
      fontSize: 18
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${achat ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down'}`
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 16,
      fontWeight: 900,
      color: col,
      letterSpacing: '.02em'
    }
  }, autoriseSimulation ? 'SETUP VALIDÉ' : 'PLAN À VÉRIFIER', " \xB7 ", achat ? 'BUY' : 'SELL'), rr && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      fontWeight: 800,
      padding: '2px 7px',
      borderRadius: 5,
      background: 'rgba(16,185,129,.2)',
      color: '#34d399',
      border: '1px solid rgba(16,185,129,.4)'
    }
  }, "R:R 1 : ", rr.toFixed(2))), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: '#cbd5e1'
    }
  }, symbol, " \xB7 ", tf, " \xB7 ", signal.nom || 'Structure Universelle & Order Flow'))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    style: {
      padding: '5px 10px',
      fontSize: 11,
      background: 'rgba(56,189,248,.18)',
      color: '#38bdf8',
      border: '1px solid rgba(56,189,248,.4)'
    },
    onClick: async () => {
      setCopyError(false);
      const texte = `${symbol} ${achat ? 'BUY' : 'SELL'} @ ${lv.entry} | SL: ${lv.stop} | TP1: ${lv.target1} | TP2: ${lv.target2 || '—'}${tp3 !== null ? ' | TP3: ' + tp3 : ''}`;
      try {
        await navigator.clipboard.writeText(texte);
        setCopie(true);
        setTimeout(() => setCopie(false), 2500);
      } catch {
        setCopie(false);
        setCopyError(true);
      }
    },
    title: "Copier les param\xE8tres du trade pour MetaTrader 5"
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${copie ? 'fa-check' : 'fa-copy'}`,
    style: {
      marginRight: 5
    }
  }), copie ? 'Copié MT5 !' : copyError ? 'Copie impossible · Réessayer' : 'Copier MT5'), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    style: {
      padding: '5px 10px',
      fontSize: 11,
      background: 'rgba(16,185,129,.18)',
      color: '#34d399',
      border: '1px solid rgba(16,185,129,.4)'
    },
    onClick: async () => {
      if (simulationLock.current || !autoriseSimulation) return;
      simulationLock.current = true;
      try {
        setDemoStatus('En cours…');
        const res = await (await api('/trades', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            pair: symbol,
            direction: achat ? 'BUY' : 'SELL',
            entry: Number(lv.entry),
            sl: Number(lv.stop),
            tp: Number.isFinite(Number(lv.target1)) ? Number(lv.target1) : null,
            status: 'open',
            notes: `Trade démo automatique — ${signal.nom || 'moteur'}`
          })
        })).json();
        if (res.success) {
          SoundEngine.playTrade();
          setDemoStatus('✅ Pris en démo !');
        } else setDemoStatus('⚠️ Erreur');
      } catch {
        setDemoStatus('❌ Erreur');
      } finally {
        simulationLock.current = false;
        setTimeout(() => setDemoStatus(''), 3000);
      }
    },
    disabled: !autoriseSimulation || demoStatus === 'En cours…',
    title: "Enregistrer une simulation locale apr\xE8s validation du moteur"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-play",
    style: {
      marginRight: 5
    }
  }), demoStatus || 'Simuler au journal'), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    style: {
      padding: '5px 10px',
      fontSize: 11,
      background: '#ef4444',
      color: '#fff',
      border: '1px solid #dc2626'
    },
    onClick: async () => {
      try {
        setDerivTradeMsg('Envoi Deriv…');
        const res = await (await api('/deriv/trade', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            symbol: symbol,
            direction: achat ? 'BUY' : 'SELL',
            amount: stake,
            duration: durationVal,
            durationUnit: 'm'
          })
        })).json();
        if (res.success) {
          SoundEngine.playTrade();
          setDerivTradeMsg(`✅ Contrat #${res.contractId} acheté !`);
        } else {
          setDerivTradeMsg('⚠️ ' + (res.error || 'Erreur Deriv'));
        }
      } catch (e) {
        setDerivTradeMsg('❌ ' + e.message);
      } finally {
        setTimeout(() => setDerivTradeMsg(''), 4500);
      }
    },
    disabled: true,
    title: "Ex\xE9cution d\u2019ordres d\xE9sactiv\xE9e : l\u2019analyse et la recherche restent disponibles"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bolt",
    style: {
      marginRight: 5
    }
  }), derivTradeMsg || 'Ordres indisponibles sur ce panneau'), /*#__PURE__*/React.createElement("button", {
    className: "btn sm ghost",
    style: {
      padding: '5px 8px',
      fontSize: 11
    },
    disabled: true,
    onClick: () => setOptionsDeriv(!optionsDeriv),
    title: "R\xE9glages de mise et dur\xE9e Deriv"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-gear"
  })), onToJournal && /*#__PURE__*/React.createElement("button", {
    className: "btn sm ghost",
    style: {
      padding: '5px 10px',
      fontSize: 11
    },
    onClick: () => onToJournal({
      pair: symbol,
      direction: achat ? 'BUY' : 'SELL',
      entry: Number(lv.entry),
      sl: Number(lv.stop),
      tp: Number.isFinite(Number(lv.target1)) ? Number(lv.target1) : null,
      timeframe: tf,
      provider,
      providerLabel,
      signalStatus: autoriseSimulation ? 'confirme' : 'surveiller',
      signalStrength: signal.force,
      notes: `Setup ${achat ? 'achat' : 'vente'} — ${signal.nom || 'moteur'}`
    }),
    title: "Enregistrer dans le journal de trading"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-floppy-disk",
    style: {
      marginRight: 5
    }
  }), "Journal"))), optionsDeriv && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 12,
      padding: '8px 16px',
      background: 'rgba(0,0,0,0.3)',
      borderBottom: '1px solid rgba(148,163,184,.1)',
      fontSize: 11,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#38bdf8',
      fontWeight: 700
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-sliders",
    style: {
      marginRight: 5
    }
  }), "Options Deriv :"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 4,
      alignItems: 'center'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#94a3b8'
    }
  }, "Mise :"), [5, 10, 25, 50, 100].map(val => /*#__PURE__*/React.createElement("button", {
    key: val,
    type: "button",
    className: `btn sm ${stake === val ? '' : 'ghost'}`,
    style: {
      padding: '2px 7px',
      fontSize: 10.5,
      borderColor: stake === val ? '#38bdf8' : 'rgba(148,163,184,.2)',
      background: stake === val ? '#38bdf8' : 'transparent',
      color: stake === val ? '#0f172a' : '#cbd5e1'
    },
    onClick: () => setStake(val)
  }, "$", val))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 4,
      alignItems: 'center',
      marginLeft: 8
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#94a3b8'
    }
  }, "Dur\xE9e :"), [1, 2, 5, 15].map(d => /*#__PURE__*/React.createElement("button", {
    key: d,
    type: "button",
    className: `btn sm ${durationVal === d ? '' : 'ghost'}`,
    style: {
      padding: '2px 7px',
      fontSize: 10.5,
      borderColor: durationVal === d ? '#38bdf8' : 'rgba(148,163,184,.2)',
      background: durationVal === d ? '#38bdf8' : 'transparent',
      color: durationVal === d ? '#0f172a' : '#cbd5e1'
    },
    onClick: () => setDurationVal(d)
  }, d, "m")))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '14px 16px',
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
      gap: 10
    }
  }, cardNiveau('1. Entrée', ttFmt(lv.entry), 'Déclenchement précis', '#38bdf8', 'ORDRE'), cardNiveau('2. Stop Loss', ttFmt(lv.stop), `Risque : -${distSL.toFixed(2)} pts`, '#f43f5e', 'INVALIDATION'), cardNiveau('3. Objectif 1', ttFmt(lv.target1), distTP1 ? `Gain : +${distTP1.toFixed(2)} pts` : 'Objectif direct', '#10b981', 'TP1'), lv.target2 ? cardNiveau('4. Objectif 2', ttFmt(lv.target2), distTP2 ? `Gain : +${distTP2.toFixed(2)} pts` : 'Extension de tendance', '#059669', 'TP2') : null, tp3 !== null && cardNiveau('5. Objectif 3', ttFmt(tp3), 'Extension fournie par le moteur', '#059669', 'TP3')), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '8px 16px',
      background: 'rgba(15,23,42,.4)',
      borderTop: '1px solid rgba(148,163,184,.1)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
      fontSize: 11,
      color: '#94a3b8'
    }
  }, /*#__PURE__*/React.createElement("span", null, "Gestion partielle et Break-Even : selon les r\xE8gles de la strat\xE9gie."), /*#__PURE__*/React.createElement("span", null, "Visualisation : niveaux trac\xE9s en direct sur le graphique ci-contre.")));
}

// ── Poste d'Analyse de Structure de Marché & Flux Universel ──────────────
function LiquidityRadar({
  report,
  price,
  symbol,
  tf,
  offline
}) {
  const [filter, setFilter] = useState('all');
  const rows = useMemo(() => {
    if (!report) return [];
    const list = v => Array.isArray(v) ? v : [];
    const valid = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
    const levels = list(report.liquidity).filter(l => valid(l?.price)).map(l => ({
      kind: 'liquidity',
      label: l.type || 'Liquidité',
      low: l.price,
      high: l.price,
      note: Number.isFinite(l.touches) ? l.touches + ' touches' : 'Niveau détecté'
    }));
    const sweeps = list(report.sweeps).map(l => ({
      kind: 'sweep',
      label: 'Sweep ' + (l?.type || ''),
      low: l?.level ?? l?.extreme,
      high: l?.level ?? l?.extreme,
      note: 'Balayage observé'
    }));
    const zones = (arr, kind, label) => list(arr).map(z => ({
      kind,
      label: label + ' ' + (z?.type || ''),
      low: z?.low,
      high: z?.high,
      note: z?.mitigated === true ? 'Mitigée' : z?.mitigated === false ? 'Non mitigée' : 'Mitigation non renseignée'
    }));
    return [...levels, ...sweeps, ...zones(report.orderBlocks, 'ob', 'OB'), ...zones(report.fvgs, 'fvg', 'FVG')].filter(r => valid(r.low) && valid(r.high) && r.high >= r.low).map(r => ({
      ...r,
      distance: valid(price) ? price < r.low ? r.low - price : price > r.high ? price - r.high : 0 : null
    })).sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  }, [report, price]);
  const visible = rows.filter(r => filter === 'all' || r.kind === filter).slice(0, 12);
  return /*#__PURE__*/React.createElement("section", {
    className: "panel pro-radar"
  }, /*#__PURE__*/React.createElement("div", {
    className: "pro-radar-head"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    className: "pro-kicker"
  }, "MARKET INTELLIGENCE"), /*#__PURE__*/React.createElement("h3", null, "Liquidity Radar"), /*#__PURE__*/React.createElement("small", null, symbol, " \xB7 ", tf, " \xB7 ", offline ? 'Données hors ligne ou non vérifiées' : 'Rapport du moteur')), /*#__PURE__*/React.createElement("span", {
    className: "badge"
  }, rows.length, " observations")), /*#__PURE__*/React.createElement("div", {
    className: "strategy-filter-row"
  }, [['all', 'Tous'], ['liquidity', 'Liquidité'], ['sweep', 'Sweeps'], ['ob', 'OB'], ['fvg', 'FVG']].map(([id, label]) => /*#__PURE__*/React.createElement("button", {
    key: id,
    className: 'strategy-filter' + (filter === id ? ' selected' : ''),
    "aria-pressed": filter === id,
    onClick: () => setFilter(id)
  }, label))), !report ? /*#__PURE__*/React.createElement("p", {
    className: "research-muted"
  }, "Rapport indisponible.") : !visible.length ? /*#__PURE__*/React.createElement("p", {
    className: "research-muted"
  }, "Aucune observation pour ce filtre.") : /*#__PURE__*/React.createElement("div", {
    className: "pro-radar-list"
  }, visible.map((r, i) => /*#__PURE__*/React.createElement("div", {
    key: r.kind + ':' + r.low + ':' + r.high + ':' + i
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("strong", null, r.label), /*#__PURE__*/React.createElement("small", null, r.note)), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", null, ttFmt(r.low), r.high !== r.low ? ' – ' + ttFmt(r.high) : ''), /*#__PURE__*/React.createElement("small", null, r.distance === null ? 'Distance inconnue' : r.distance === 0 ? 'Prix dans la zone' : 'Distance ' + ttFmt(r.distance)))))), /*#__PURE__*/React.createElement("p", {
    className: "pro-radar-note"
  }, "Tri par proximit\xE9 du prix. Une zone d\xE9tect\xE9e ne constitue pas un signal d'entr\xE9e."));
}
function OpportunityRadar({
  statuts,
  actifs,
  onSelect
}) {
  const [onlyValid, setOnlyValid] = useState(false);
  const rows = (Array.isArray(statuts) ? statuts : []).filter(s => s && s.frais === true && actifs.some(a => a.symbol === s.symbole && a.provider === s.provider && (!a.tf || a.tf === s.timeframe))).filter(s => !onlyValid || s.statut === 'VALID').sort((a, b) => Number(b.statut === 'VALID') - Number(a.statut === 'VALID') || (Number.isFinite(b.score) ? b.score : -1) - (Number.isFinite(a.score) ? a.score : -1)).slice(0, 10);
  return /*#__PURE__*/React.createElement("section", {
    className: "panel pro-radar"
  }, /*#__PURE__*/React.createElement("div", {
    className: "pro-radar-head"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    className: "pro-kicker"
  }, "SCANNER"), /*#__PURE__*/React.createElement("h3", null, "Opportunit\xE9s surveill\xE9es"), /*#__PURE__*/React.createElement("small", null, "March\xE9s actifs \xB7 \xE9valuations fra\xEEches seulement")), /*#__PURE__*/React.createElement("label", {
    className: "pro-radar-toggle"
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: onlyValid,
    onChange: e => setOnlyValid(e.target.checked)
  }), " Valid\xE9es")), rows.length ? /*#__PURE__*/React.createElement("div", {
    className: "pro-radar-list"
  }, rows.map((s, i) => /*#__PURE__*/React.createElement("button", {
    key: i,
    className: "pro-opportunity",
    onClick: () => onSelect(s.symbole, s.provider, s.timeframe)
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("strong", null, s.symbole, " \xB7 ", s.timeframe), /*#__PURE__*/React.createElement("small", null, s.strategie || 'Évaluation moteur', " \xB7 ", s.direction || 'UNKNOWN')), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement(TtPill, {
    tone: s.statut === 'VALID' ? 'ok' : s.statut === 'WAITING' ? 'warn' : 'neu'
  }, s.statut || '—'), /*#__PURE__*/React.createElement("small", null, Number.isFinite(s.score) ? 'Score ' + s.score.toFixed(2) : 'Score non renseigné'))))) : /*#__PURE__*/React.createElement("p", {
    className: "research-muted"
  }, "Aucune \xE9valuation fra\xEEche correspondant exactement \xE0 la s\xE9lection."), /*#__PURE__*/React.createElement("p", {
    className: "pro-radar-note"
  }, "Le score interne n'est pas une probabilit\xE9 de r\xE9ussite."));
}
function MarketStructureCard({
  decision,
  signal,
  report,
  price,
  symbol,
  tf
}) {
  const st = report && report.structure ? report.structure : {};
  const ev = st.event || null;
  const sweeps = report && report.sweeps || [];
  const obs = report && report.orderBlocks || [];
  const fvgs = report && report.fvgs || [];

  // 1. Sweep de liquidité
  const sweepValide = sweeps.length > 0;
  const dernierSweep = sweeps.length ? sweeps[sweeps.length - 1] : null;

  // 2. CHoCH
  const chochValide = ev?.type === 'CHoCH';

  // 3. Retest Order Block / FVG
  const zoneValide = obs.length > 0 || fvgs.length > 0;
  const derniereZone = obs.length ? obs[obs.length - 1] : fvgs.length ? fvgs[fvgs.length - 1] : null;
  const lv = signal && signal.levels ? signal.levels : null;
  const sens = signal && signal.sens || (decision && decision.decision === 'ACHAT' ? 'long' : decision && decision.decision === 'VENTE' ? 'short' : null);
  const executables = signal?.executable === true && decision?.risque?.ok === true && ['ACHAT', 'VENTE'].includes(decision.decision);

  // Phase globale
  let phaseTitre = 'AUCUN PLAN EXÉCUTABLE CONFIRMÉ';
  let phaseSous = 'Le moteur surveille les sommets et creux pour identifier une prise de liquidité ou épuisement.';
  let phaseTone = 'warn';
  if (executables && lv) {
    phaseTitre = `PLAN VALIDÉ PAR LE MOTEUR (${sens === 'long' ? 'ACHAT' : 'VENTE'})`;
    phaseSous = 'Le moteur indique un plan exécutable selon les contrôles disponibles. Consulter le détail des conditions et du risque.';
    phaseTone = 'ok';
  } else if (chochValide && zoneValide) {
    phaseTitre = 'STRUCTURE ET ZONE IDENTIFIÉES';
    phaseSous = 'Une cassure et une zone sont présentes dans le rapport. Leur enchaînement et le retest restent à vérifier.';
    phaseTone = 'info';
  } else if (sweepValide) {
    phaseTitre = 'BALAYAGE OBSERVÉ — CONFIRMATION À VÉRIFIER';
    phaseSous = 'Prise de liquidité enregistrée. Une clôture au-delà de la structure opposée est requise pour valider le retournement.';
    phaseTone = 'warn';
  }
  const tTone = TT_TONE[phaseTone] || TT_TONE.warn;
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 0,
      marginBottom: 12,
      overflow: 'hidden',
      borderColor: 'rgba(56,189,248,.35)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '12px 16px',
      background: 'rgba(56,189,248,.07)',
      borderBottom: '1px solid rgba(56,189,248,.2)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-landmark",
    style: {
      color: '#38bdf8',
      fontSize: 16
    }
  }), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      fontWeight: 900,
      letterSpacing: '.03em',
      color: '#f0f9ff'
    }
  }, "POSTE DE STRUCTURE DE MARCH\xC9 & FLUX \xB7 ", symbol || 'XAUUSD', " ", tf || 'M5'), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10.5,
      color: '#94a3b8'
    }
  }, "Observations de structure \xB7 confirmation et risque selon la strat\xE9gie"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 6
    }
  }, /*#__PURE__*/React.createElement(TtPill, {
    tone: phaseTone
  }, phaseTitre.split(' : ')[0]))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '10px 16px',
      background: tTone.bg,
      borderBottom: '1px solid ' + TT.line
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      fontWeight: 800,
      color: tTone.c
    }
  }, phaseTitre), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)',
      marginTop: 2
    }
  }, phaseSous)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
      borderBottom: '1px solid ' + TT.line
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '12px 14px',
      borderRight: '1px solid ' + TT.line
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      fontWeight: 800,
      textTransform: 'uppercase',
      color: 'var(--dim)'
    }
  }, "1. Balayage (Liquidit\xE9 R1)"), /*#__PURE__*/React.createElement(TtPill, {
    tone: sweepValide ? 'ok' : 'neu'
  }, sweepValide ? 'OBSERVÉ' : '◷ EN ATTENTE')), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: '#e2e8f0'
    }
  }, dernierSweep ? `Mèche au-${dernierSweep.type === 'high' ? 'dessus du sommet' : 'dessous du creux'} à ${ttFmt(dernierSweep.level ?? dernierSweep.extreme ?? dernierSweep.price)}` : 'Aucun balayage actif sur la fenêtre courante.'), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: 'var(--dim)',
      marginTop: 4
    }
  }, "Purge des stops de protection avant mouvement directionnel.")), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '12px 14px',
      borderRight: '1px solid ' + TT.line
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      fontWeight: 800,
      textTransform: 'uppercase',
      color: 'var(--dim)'
    }
  }, "2. Rupture (Cassure R2)"), /*#__PURE__*/React.createElement(TtPill, {
    tone: chochValide ? 'ok' : 'neu'
  }, chochValide ? 'OBSERVÉ' : '◷ EN ATTENTE')), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: '#e2e8f0'
    }
  }, ev && ev.type === 'CHoCH' ? `Cassure ${ev.direction === 'bullish' ? 'haussière' : 'baissière'} clôturée à ${ttFmt(ev.level)}` : 'En attente de clôture franche au-delà de la structure.'), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: 'var(--dim)',
      marginTop: 4
    }
  }, "Changement de caract\xE8re confirmant le transfert de liquidit\xE9.")), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '12px 14px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      fontWeight: 800,
      textTransform: 'uppercase',
      color: 'var(--dim)'
    }
  }, "3. Zone Retest (Zone Cl\xE9 R3)"), /*#__PURE__*/React.createElement(TtPill, {
    tone: zoneValide ? 'ok' : 'neu'
  }, zoneValide ? '✓ IDENTIFIÉE' : '◷ EN ATTENTE')), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: '#e2e8f0'
    }
  }, derniereZone ? `Zone ${derniereZone.type || ''} : ${ttFmt(derniereZone.low)} – ${ttFmt(derniereZone.high)}` : 'Aucune zone clé non mitigée à proximité immédiate.'), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: 'var(--dim)',
      marginTop: 4
    }
  }, "Zone d\\'\xE9quilibre pour entr\xE9e avec ratio R:R \xE9lev\xE9."))), /*#__PURE__*/React.createElement("div", {
    className: "pro-radar-note"
  }, "Frais et gestion des sorties : selon le profil de risque et les donn\xE9es v\xE9rifi\xE9es du moteur. Aucun montant fixe pr\xE9sum\xE9."));
}

// ── Condition Tracker : ✓ REMPLIE / ◷ EN ATTENTE / ✕ MANQUANTE ────────────
function ConditionChecklist({
  items
}) {
  if (!items || !items.length) {
    return /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11.5,
        color: 'var(--dim)'
      }
    }, "Aucune condition d\xE9taill\xE9e disponible pour cette strat\xE9gie.");
  }
  const etat = it => {
    if (it.ok === true) return {
      ico: 'fa-check',
      tone: 'ok',
      label: 'REMPLIE'
    };
    if (it.ok === false) return {
      ico: 'fa-xmark',
      tone: 'bad',
      label: 'MANQUANTE'
    };
    return {
      ico: 'fa-clock',
      tone: 'warn',
      label: 'EN ATTENTE'
    };
  };
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, items.map((it, i) => {
    const e = etat(it);
    const t = TT_TONE[e.tone];
    return /*#__PURE__*/React.createElement("div", {
      key: i,
      style: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        padding: '5px 8px',
        borderRadius: 6,
        background: 'rgba(148,163,184,.045)'
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: `fas ${e.ico}`,
      style: {
        color: t.c,
        fontSize: 10,
        marginTop: 3,
        width: 10
      }
    }), /*#__PURE__*/React.createElement("span", {
      style: {
        flex: 1,
        fontSize: 12,
        color: '#dbe4f0'
      }
    }, it.nom, it.valeur !== undefined && it.valeur !== null && String(it.valeur) !== '' && /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--muted)'
      }
    }, " = ", String(it.valeur)), it.seuil ? /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)'
      }
    }, " (seuil ", String(it.seuil), ")") : null, it.detail && /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)'
      }
    }, " \u2014 ", it.detail)), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 9.5,
        fontWeight: 700,
        color: t.c,
        whiteSpace: 'nowrap'
      }
    }, e.label));
  }));
}

// ── Strategy Card : une stratégie = un état lisible + conditions repliables ─
function StrategyCard({
  nom,
  categorie,
  etat,
  direction,
  conditionsOk,
  conditionsTotal,
  etape,
  prochaine,
  at,
  conditions,
  defautOuvert
}) {
  const ETATS = {
    VALIDEE: {
      label: 'VALIDÉE',
      tone: 'ok',
      ico: 'fa-circle-check'
    },
    ACTIVE: {
      label: 'ACTIVE',
      tone: 'info',
      ico: 'fa-satellite-dish'
    },
    ATTENTE: {
      label: 'EN ATTENTE',
      tone: 'warn',
      ico: 'fa-clock'
    },
    BLOQUEE: {
      label: 'BLOQUÉE',
      tone: 'bad',
      ico: 'fa-circle-xmark'
    },
    INACTIVE: {
      label: 'INACTIVE',
      tone: 'neu',
      ico: 'fa-circle-minus'
    },
    EXPIREE: {
      label: 'EXPIRÉE',
      tone: 'neu',
      ico: 'fa-hourglass-end'
    }
  };
  const e = ETATS[etat] || ETATS.INACTIVE;
  const t = TT_TONE[e.tone];
  const sensCol = direction === 'BUY' || direction === 'long' ? TT.ok : direction === 'SELL' || direction === 'short' ? TT.bad : TT.neu;
  const sensLab = direction === 'BUY' || direction === 'long' ? 'ACHAT' : direction === 'SELL' || direction === 'short' ? 'VENTE' : 'NEUTRE';
  return /*#__PURE__*/React.createElement("details", {
    open: !!defautOuvert,
    style: {
      border: `1px solid ${t.c}33`,
      borderRadius: 10,
      background: 'rgba(148,163,184,.03)',
      overflow: 'hidden'
    }
  }, /*#__PURE__*/React.createElement("summary", {
    style: {
      cursor: 'pointer',
      padding: '9px 11px',
      listStyle: 'none',
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${e.ico}`,
    style: {
      color: t.c,
      fontSize: 12
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 12.5,
      color: '#e8eef7'
    }
  }, nom), /*#__PURE__*/React.createElement(TtPill, {
    tone: e.tone
  }, e.label), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      fontWeight: 700,
      color: sensCol
    }
  }, sensLab), conditionsTotal > 0 && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      fontVariantNumeric: 'tabular-nums'
    }
  }, conditionsOk, "/", conditionsTotal, " conditions"), categorie && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)'
    }
  }, "\xB7 ", categorie), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), at && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10,
      color: 'var(--dim)'
    }
  }, ttAge(at))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '0 11px 11px'
    }
  }, etape && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)',
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-route",
    style: {
      marginRight: 6,
      color: TT.info,
      fontSize: 10
    }
  }), etape), prochaine && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: TT.warn,
      marginBottom: 7
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-arrow-right",
    style: {
      marginRight: 6,
      fontSize: 9
    }
  }), "Pour avancer : ", prochaine), /*#__PURE__*/React.createElement(ConditionChecklist, {
    items: conditions
  })));
}

// ── NIVEAU 02 : Strategy Monitor ─────────────────────────────────────────
function StrategyMonitor({
  playbooks,
  signaux,
  statuts,
  filtre,
  setFiltre,
  typeTrade,
  setTypeTrade
}) {
  const FILTRES = [['all', 'Toutes'], ['BUY', 'Achat'], ['SELL', 'Vente'], ['validated', 'Validées'], ['waiting', 'En attente'], ['blocked', 'Bloquées'], ['scalping', 'Scalping'], ['intraday', 'Intraday'], ['swing', 'Swing']];

  // 1. Types de trade (playbooks) — la lecture « métier » de l'avancement.
  const pbs = (playbooks || []).map(pb => {
    const etat = pb.pret ? 'VALIDEE' : pb.prerequisOk < pb.prerequisTotal ? 'BLOQUEE' : 'ATTENTE';
    const conditions = [...(pb.prerequis || []).map(p => ({
      nom: p.label,
      ok: p.ok === true,
      detail: p.detail
    })), ...(pb.etapes || []).map(e => ({
      nom: `Étape ${e.numero} — ${e.label}`,
      ok: e.ok === null || e.ok === undefined ? null : e.ok === true,
      detail: e.detail
    }))];
    return {
      cle: 'pb:' + pb.type,
      nom: pb.nom,
      categorie: 'Type de trade',
      type: pb.type,
      etat,
      direction: null,
      conditionsOk: conditions.filter(c => c.ok === true).length,
      conditionsTotal: conditions.length,
      etape: `${pb.avancement} · ${pb.duree} · ${(pb.timeframes || []).join('/')}`,
      prochaine: pb.pret ? null : pb.blocage || null,
      conditions,
      at: null,
      defautOuvert: pb.pret
    };
  });

  // 2. Signaux par stratégie/motif du moteur (arbitrage réel).
  const sigs = (signaux || []).map((s, i) => ({
    cle: 'sig:' + (s.id || i),
    nom: s.nom || s.id || 'Signal',
    categorie: s.source === 'strategie' ? 'Stratégie' : s.source === 'structure' ? 'Structure' : 'Motif',
    etat: s.status === 'confirme' ? 'VALIDEE' : s.status === 'surveiller' ? 'ATTENTE' : 'BLOQUEE',
    direction: s.sens,
    conditionsOk: (s.conditions || []).filter(c => c.ok).length,
    conditionsTotal: (s.conditions || []).length,
    etape: `force ${Number(s.force || 0).toFixed(2)}/1`,
    prochaine: s.raison || null,
    conditions: (s.conditions || []).map(c => ({
      nom: c.nom,
      valeur: c.valeur,
      seuil: c.seuil,
      ok: c.ok
    })),
    at: null,
    defautOuvert: false
  }));

  // 3. Évaluations persistées (toutes les stratégies suivies).
  const evals = (statuts || []).map((s, i) => ({
    cle: 'ev:' + i,
    nom: s.strategie + (s.version ? ` v${s.version}` : ''),
    categorie: `${s.symbole || ''} ${s.timeframe || ''}`.trim(),
    etat: s.statut === 'VALID' ? 'VALIDEE' : s.statut === 'WAITING' ? 'ATTENTE' : s.statut === 'INVALID' ? 'BLOQUEE' : 'INACTIVE',
    direction: s.direction,
    conditionsOk: s.conditionRemplies,
    conditionsTotal: s.conditionTotal,
    etape: s.score !== null && s.score !== undefined ? `score ${Number(s.score).toFixed(2)}` : null,
    prochaine: (s.obligatoiresManquantes || []).length ? `manque : ${s.obligatoiresManquantes.join(', ')}` : null,
    conditions: (s.obligatoiresManquantes || []).map(nom => ({
      nom,
      ok: false
    })),
    at: s.ageMs,
    defautOuvert: false
  }));
  let tous = [...pbs, ...sigs, ...evals];

  // Filtres
  if (filtre === 'validated') tous = tous.filter(x => x.etat === 'VALIDEE');else if (filtre === 'waiting') tous = tous.filter(x => x.etat === 'ATTENTE');else if (filtre === 'blocked') tous = tous.filter(x => x.etat === 'BLOQUEE');else if (filtre === 'BUY') tous = tous.filter(x => x.direction === 'BUY' || x.direction === 'long');else if (filtre === 'SELL') tous = tous.filter(x => x.direction === 'SELL' || x.direction === 'short');else if (['scalping', 'intraday', 'swing'].includes(filtre)) {
    tous = tous.filter(x => x.type === filtre || x.cle.startsWith('pb:') && x.type === filtre);
  }
  if (typeTrade !== 'auto') tous = tous.filter(x => x.type === typeTrade);

  // Compteurs réels
  const compte = etat => tous.filter(x => x.etat === etat).length;
  const nbValides = compte('VALIDEE'),
    nbAttente = compte('ATTENTE'),
    nbBloquees = compte('BLOQUEE');
  const nbStrategies = new Set((statuts || []).map(s => s.strategie)).size;
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '13px 15px',
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 9,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-layer-group",
    style: {
      color: TT.info
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13
    }
  }, "\xC9tat des strat\xE9gies"), /*#__PURE__*/React.createElement(TtPill, {
    tone: "ok"
  }, nbValides, " valid\xE9e", nbValides > 1 ? 's' : ''), /*#__PURE__*/React.createElement(TtPill, {
    tone: "warn"
  }, nbAttente, " en attente"), /*#__PURE__*/React.createElement(TtPill, {
    tone: "bad"
  }, nbBloquees, " bloqu\xE9e", nbBloquees > 1 ? 's' : ''), nbStrategies > 0 && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)'
    }
  }, nbStrategies, " strat\xE9gie(s) \xE9valu\xE9e(s)"), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Filtrer les strat\xE9gies",
    style: {
      width: 'auto',
      margin: 0,
      padding: '4px 8px',
      fontSize: 11.5
    },
    value: typeTrade,
    onChange: e => setTypeTrade(e.target.value)
  }, /*#__PURE__*/React.createElement("option", {
    value: "auto"
  }, "Tous les types"), (playbooks || []).map(pb => /*#__PURE__*/React.createElement("option", {
    key: pb.type,
    value: pb.type
  }, pb.nom)))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 5,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, FILTRES.map(([k, lab]) => /*#__PURE__*/React.createElement("button", {
    key: k,
    onClick: () => setFiltre(k),
    style: {
      fontSize: 11,
      fontWeight: 600,
      padding: '4px 9px',
      borderRadius: 999,
      cursor: 'pointer',
      fontFamily: 'inherit',
      border: `1px solid ${filtre === k ? TT.info + '88' : 'var(--border)'}`,
      background: filtre === k ? TT.infoBg : 'transparent',
      color: filtre === k ? '#93c5fd' : 'var(--muted)'
    }
  }, lab))), /*#__PURE__*/React.createElement(TtLabel, {
    style: {
      marginBottom: 6
    }
  }, "Cheminement du signal & strat\xE9gies en cours"), tous.length === 0 ? /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--muted)',
      padding: '8px 10px',
      borderRadius: 8,
      background: 'rgba(148,163,184,.05)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-minus",
    style: {
      marginRight: 7
    }
  }), "Aucune strat\xE9gie ne correspond \xE0 ce filtre. Le moteur n'en invente pas.") : /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 7
    }
  }, tous.map(x => /*#__PURE__*/React.createElement(StrategyCard, {
    key: x.cle,
    nom: x.nom,
    categorie: x.categorie,
    etat: x.etat,
    direction: x.direction,
    conditionsOk: x.conditionsOk,
    conditionsTotal: x.conditionsTotal,
    etape: x.etape,
    prochaine: x.prochaine,
    at: x.at,
    conditions: x.conditions,
    defautOuvert: x.defautOuvert
  }))));
}

// ── Matrice multi-timeframes ─────────────────────────────────────────────
function MultiTimeframeMatrix({
  confluence
}) {
  if (!confluence || !confluence.confluence) {
    return /*#__PURE__*/React.createElement("div", {
      className: "panel",
      style: {
        padding: '11px 14px',
        marginBottom: 12
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 12,
        color: 'var(--muted)'
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-crosshairs",
      style: {
        marginRight: 7,
        color: TT.neu
      }
    }), "Alignement multi-timeframes indisponible (historique insuffisant sur les unit\xE9s sup\xE9rieures)."));
  }
  const c = confluence.confluence;
  const detail = c.detail || [];
  const parTF = new Map((confluence.parTimeframe || []).map(x => [x.tf, x]));
  const tendCol = t => t === 'bullish' ? TT.ok : t === 'bearish' ? TT.bad : TT.warn;
  const tendLab = t => t === 'bullish' ? 'HAUSSIER' : t === 'bearish' ? 'BAISSIER' : 'RANGE';
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '13px 15px',
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 9,
      flexWrap: 'wrap',
      marginBottom: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-crosshairs",
    style: {
      color: TT.warn
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13
    }
  }, "Alignement multi-timeframes"), /*#__PURE__*/React.createElement(TtPill, {
    tone: c.aligne ? 'ok' : 'warn'
  }, c.aligne ? 'ALIGNÉ' : 'NON ALIGNÉ', " \xB7 ", c.nbAlignes, "/", detail.length), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)'
    }
  }, "seuil ", c.seuilAlignes, " unit\xE9(s)")), /*#__PURE__*/React.createElement("div", {
    className: "m-bar",
    role: "progressbar",
    "aria-valuemin": 0,
    "aria-valuemax": detail.length || 1,
    "aria-valuenow": c.nbAlignes,
    "aria-label": `Alignement ${c.nbAlignes} sur ${detail.length || 0} unités de temps`,
    style: {
      height: 4,
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "m-bar__fill",
    "data-animate": "in",
    style: {
      '--m-value': detail.length ? c.nbAlignes / detail.length : 0,
      background: c.aligne ? TT.ok : TT.warn
    }
  })), /*#__PURE__*/React.createElement("div", {
    className: "m-list",
    style: {
      display: 'flex',
      gap: 5,
      overflowX: 'auto',
      paddingBottom: 4
    }
  }, detail.map(t => {
    const info = parTF.get(t.tf) || {};
    const col = tendCol(t.tendance);
    return /*#__PURE__*/React.createElement("div", {
      key: t.tf,
      style: {
        minWidth: 74,
        flex: '1 0 auto',
        textAlign: 'center',
        padding: '7px 6px',
        borderRadius: 8,
        border: `1px solid ${t.confirme ? col + '77' : 'var(--border)'}`,
        background: t.confirme ? col + '14' : 'rgba(148,163,184,.04)'
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11.5,
        fontWeight: 800,
        color: '#e8eef7'
      }
    }, t.tf), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 9.5,
        fontWeight: 700,
        color: col,
        marginTop: 2
      }
    }, tendLab(t.tendance)), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 9.5,
        color: 'var(--dim)',
        marginTop: 1
      }
    }, info.direction && info.direction !== 'NEUTRE' ? info.direction : '—'), /*#__PURE__*/React.createElement("i", {
      className: `fas ${t.confirme ? 'fa-circle-check' : 'fa-circle-minus'}`,
      style: {
        fontSize: 9,
        color: t.confirme ? TT.ok : TT.neu,
        marginTop: 3
      }
    }));
  })), c.motif && /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '8px 0 0',
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, c.motif), c.contreTendance && /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '4px 0 0',
      fontSize: 11,
      color: TT.bad
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 5
    }
  }), "Contre-tendance d\xE9tect\xE9e : le signal va contre une unit\xE9 sup\xE9rieure."));
}

// ── Signal Explanation — les 4 couches, séparées ─────────────────────────
function SignalExplanation({
  trace,
  decision,
  signal
}) {
  if (!trace && !signal) {
    return /*#__PURE__*/React.createElement("div", {
      className: "panel",
      style: {
        padding: '11px 14px',
        marginBottom: 12
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 12,
        color: 'var(--muted)'
      }
    }, "Explication indisponible : le moteur n'a pas encore arbitr\xE9 ce march\xE9."));
  }
  const couches = trace ? [{
    n: '1',
    k: 'Biais du marché',
    v: trace.arbitrage ? trace.arbitrage.biais : null,
    o: trace.detection
  }, {
    n: '2',
    k: 'Validation stratégie',
    v: trace.validation && trace.validation.resume,
    o: trace.validation
  }, {
    n: '3',
    k: 'Confirmation d\'entrée',
    v: trace.confirmation && trace.confirmation.resume,
    o: trace.confirmation
  }, {
    n: '4',
    k: 'Éligibilité d\'exécution',
    v: trace.execution && trace.execution.resume,
    o: trace.execution
  }] : [];
  // Premier blocage réel, tous niveaux confondus.
  let blocage = null;
  if (trace) {
    for (const niveau of ['validation', 'confirmation', 'execution']) {
      const t = trace[niveau];
      if (!t || !Array.isArray(t.details)) continue;
      const d = t.details.find(x => x.ok === false && x.blocages && x.blocages.length);
      if (d) {
        blocage = `${d.nom} — ${d.blocages[0]}`;
        break;
      }
    }
  }
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '13px 15px',
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 9,
      marginBottom: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-question",
    style: {
      color: TT.info
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13
    }
  }, "Pourquoi cette d\xE9cision")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 6
    }
  }, couches.map(c => {
    const ok = c.o && c.o.ok === true;
    const tone = !c.o ? 'neu' : ok ? 'ok' : 'warn';
    const t = TT_TONE[tone];
    return /*#__PURE__*/React.createElement("div", {
      key: c.k,
      style: {
        display: 'flex',
        gap: 9,
        alignItems: 'baseline',
        fontSize: 12,
        padding: '5px 8px',
        borderRadius: 6,
        background: t.bg
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 9.5,
        fontWeight: 800,
        color: t.c,
        minWidth: 12
      }
    }, c.n), /*#__PURE__*/React.createElement("b", {
      style: {
        color: t.c,
        minWidth: 150
      }
    }, c.k), /*#__PURE__*/React.createElement("span", {
      style: {
        flex: 1,
        color: 'var(--muted)'
      }
    }, c.v || (c.o ? c.o.resume : 'non évalué')), /*#__PURE__*/React.createElement("i", {
      className: `fas ${ok ? 'fa-check' : c.o ? 'fa-xmark' : 'fa-minus'}`,
      style: {
        color: t.c,
        fontSize: 10
      }
    }));
  })), blocage && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8,
      padding: '7px 10px',
      borderRadius: 7,
      background: TT.badBg,
      border: '1px solid ' + TT.bad + '44',
      fontSize: 11.5,
      color: '#fca5a5'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-lock",
    style: {
      marginRight: 7
    }
  }), "Ce qui bloque : ", blocage), decision && decision.raison && /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '8px 0 0',
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, "Arbitrage : ", decision.raison), signal && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 9,
      paddingTop: 8,
      borderTop: '1px solid ' + TT.line,
      fontSize: 11.5,
      color: 'var(--muted)',
      display: 'flex',
      gap: 4,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontWeight: 600,
      color: '#dbe4f0'
    }
  }, "D\xE9tail du verdict"), /*#__PURE__*/React.createElement("span", null, signal.confirmations, "/", (signal.reglesEvaluees || signal.reglesActives || []).length || signal.confirmations, " r\xE8gle(s) d'accord"), /*#__PURE__*/React.createElement("span", {
    title: signal.forceDetail ? signal.forceDetail.lecture : 'Score interne du moteur — ce n\'est pas un taux de réussite.'
  }, ' · ', "force ", signal.forceNiveau || '—', ' ', /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, "(", Number(signal.strength || 0).toFixed(2), "/1)")), signal.trend ? /*#__PURE__*/React.createElement("span", null, ' · ', "tendance ", signal.trend) : null, (signal.reglesSansAvis || []).length > 0 && /*#__PURE__*/React.createElement("span", {
    title: (signal.reglesLecture || '') + ' — une règle sans avis n\'est ni d\'accord ni contre : elle n\'a rien trouvé sur ce graphique.',
    style: {
      color: 'var(--dim)'
    }
  }, ' · ', signal.reglesSansAvis.length, " sans avis (", signal.reglesSansAvis.join(', '), ")"), (signal.reglesOpposees || []).length > 0 && /*#__PURE__*/React.createElement("span", {
    style: {
      color: TT.bad
    }
  }, ' · ', signal.reglesOpposees.length, " contre (", signal.reglesOpposees.join(', '), ")")));
}

// ── NIVEAU 01 : Market Intelligence (structure du marché) ────────────────
function MarketStructurePanel({
  carte,
  report
}) {
  if (!carte) return null;
  const tendCol = carte.tendance === 'bullish' ? TT.ok : carte.tendance === 'bearish' ? TT.bad : TT.warn;
  const tendLab = carte.tendance === 'bullish' ? 'HAUSSIÈRE' : carte.tendance === 'bearish' ? 'BAISSIÈRE' : 'RANGE';
  const liq = (carte.liquidite || []).slice().sort((a, b) => (a.distanceAtr ?? 99) - (b.distanceAtr ?? 99))[0];
  const z = carte.zoneLaPlusProche;
  const ev = carte.evenement;
  const pos = carte.position;
  const cell = (label, valeur, couleur) => /*#__PURE__*/React.createElement("div", {
    style: {
      minWidth: 118
    }
  }, /*#__PURE__*/React.createElement(TtLabel, null, label), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      fontWeight: 700,
      color: couleur || '#e2e8f0',
      marginTop: 2
    }
  }, valeur));
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '13px 15px',
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 9,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 9.5,
      fontWeight: 800,
      color: TT.info,
      letterSpacing: '.08em'
    }
  }, "01"), /*#__PURE__*/React.createElement("i", {
    className: "fas fa-sitemap",
    style: {
      color: TT.info
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13
    }
  }, "Intelligence de march\xE9"), carte.session && carte.session.killZone && carte.session.killZone !== 'aucune en ce moment' && /*#__PURE__*/React.createElement(TtPill, {
    tone: "warn"
  }, "kill zone ", carte.session.killZone)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 20,
      flexWrap: 'wrap'
    }
  }, cell('Tendance', tendLab, tendCol), ev ? cell('Dernière cassure', `${ev.type} @ ${ttFmt(ev.niveau)}`, ev.sens === 'long' ? TT.ok : TT.bad) : cell('Dernière cassure', 'aucune (range)', 'var(--muted)'), pos ? cell('Position', `${pos.zone}`, pos.zone === 'premium' ? TT.bad : TT.ok) : null, z ? cell('Zone la plus proche', `${z.type} · ${z.distanceAtr} ATR`, '#93c5fd') : null, liq ? cell('Liquidité', `${liq.type} ${ttFmt(liq.prix)}`, TT.warn) : null, Number.isFinite(carte.atr) ? cell('ATR', ttFmt(carte.atr), 'var(--muted)') : null, carte.session ? cell('Session', carte.session.courante || '—', 'var(--muted)') : null), report && /*#__PURE__*/React.createElement("details", {
    style: {
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("summary", {
    style: {
      cursor: 'pointer',
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, "D\xE9tail technique (Fibonacci, niveaux, inventaire)"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 8,
      marginTop: 8,
      fontSize: 11.5
    }
  }, report.structure && /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)'
    }
  }, "Structure : tendance ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#e2e8f0'
    }
  }, report.structure.trend), report.structure.recent && report.structure.recent.length > 0 && /*#__PURE__*/React.createElement(React.Fragment, null, " \xB7 ", (report.structure.recent || []).map(r => `${r.label} ${ttFmt(r.price)}`).join(' · '))), report.fibLevels && /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)'
    }
  }, "Fibonacci (", report.fibLevels.sens, ") :\xA0", Object.entries(report.fibLevels.levels).map(([k, v]) => `${k}=${ttFmt(v)}`).join(' · ')), Array.isArray(report.levels) && report.levels.length > 0 && /*#__PURE__*/React.createElement("div", {
    tabIndex: 0,
    role: "region",
    "aria-label": "Niveaux calcul\xE9s",
    style: {
      maxHeight: 160,
      overflowY: 'auto'
    }
  }, report.levels.slice(0, 40).map((l, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 10,
      padding: '3px 0',
      borderBottom: '1px solid ' + TT.line
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, l.kind), /*#__PURE__*/React.createElement("b", {
    style: {
      fontVariantNumeric: 'tabular-nums'
    }
  }, ttFmt(l.price))))))));
}

// ── Panneau Order Flow & Volume Profile Institutionnel ──────────────────
function OrderFlowPanel({
  report
}) {
  if (!report) return null;
  const of = report.orderFlow || {};
  const vp = report.volumeProfile || {};
  const deltas = Array.isArray(of.delta) ? of.delta : [];
  const dernierDelta = deltas.length ? deltas[deltas.length - 1] : 0;
  const deltaCumule = deltas.slice(-20).reduce((acc, v) => acc + (Number(v) || 0), 0);
  const estAcheteur = deltaCumule > 0 && dernierDelta >= 0;
  const estVendeur = deltaCumule < 0 && dernierDelta <= 0;
  const fluxTone = estAcheteur ? '#10b981' : estVendeur ? '#f43f5e' : '#38bdf8';
  const fluxBg = estAcheteur ? 'rgba(16,185,129,.1)' : estVendeur ? 'rgba(244,63,94,.1)' : 'rgba(56,189,248,.1)';
  const fluxTitre = estAcheteur ? '🟢 FLUX ACHETEUR INSTITUTIONNEL (Accumulation)' : estVendeur ? '🔴 FLUX VENDEUR INSTITUTIONNEL (Distribution)' : '⚪ FLUX VOLUMÉTRIQUE ÉQUILIBRÉ / PHASE D\'ATTENTE';
  const cardMeta = (label, valeur, couleur, sous) => /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(15,23,42,.65)',
      border: `1px solid ${couleur ? couleur + '33' : 'rgba(148,163,184,.15)'}`,
      borderRadius: 8,
      padding: '10px 12px',
      flex: '1 1 120px',
      minWidth: 110
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      fontWeight: 800,
      textTransform: 'uppercase',
      letterSpacing: '.05em',
      color: '#94a3b8'
    }
  }, label), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 16,
      fontWeight: 900,
      color: couleur || '#f8fafc',
      marginTop: 2,
      fontVariantNumeric: 'tabular-nums'
    }
  }, valeur), sous && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10,
      color: '#64748b',
      marginTop: 2
    }
  }, sous));
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 0,
      marginBottom: 12,
      overflow: 'hidden',
      border: `1px solid ${fluxTone}44`,
      borderRadius: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '12px 16px',
      background: fluxBg,
      borderBottom: `1px solid ${fluxTone}33`,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 9
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-chart-simple",
    style: {
      color: fluxTone,
      fontSize: 15
    }
  }), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      fontWeight: 900,
      color: '#f8fafc',
      letterSpacing: '.01em'
    }
  }, "Flux d'Ordres & Profil de Volume (Order Flow)"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      fontWeight: 700,
      color: fluxTone,
      marginTop: 1
    }
  }, fluxTitre))), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 11,
      fontWeight: 800,
      background: fluxTone + '22',
      color: fluxTone,
      border: `1px solid ${fluxTone}44`
    }
  }, "CVD (20) : ", deltaCumule > 0 ? '+' : '', deltaCumule.toFixed(0))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '12px 16px',
      display: 'flex',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, cardMeta('CVD Cumulé (20)', `${deltaCumule > 0 ? '+' : ''}${deltaCumule.toFixed(0)}`, deltaCumule > 0 ? '#10b981' : deltaCumule < 0 ? '#f43f5e' : '#94a3b8', 'Pression globale'), cardMeta('Dernier Delta', `${dernierDelta > 0 ? '+' : ''}${Number(dernierDelta).toFixed(1)}`, dernierDelta > 0 ? '#10b981' : '#f43f5e', 'Dernière bougie'), vp.poc ? cardMeta('POC Institutionnel', ttFmt(vp.poc), '#ef4444', 'Volume max (Aimant)') : null, vp.vah ? cardMeta('VAH (Haut 70%)', ttFmt(vp.vah), '#60a5fa', 'Résistance Value') : null, vp.val ? cardMeta('VAL (Bas 70%)', ttFmt(vp.val), '#60a5fa', 'Support Value') : null), (of.imbalances && of.imbalances.length > 0 || of.absorption && of.absorption.length > 0) && /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '10px 16px',
      background: 'rgba(15,23,42,.4)',
      borderTop: '1px solid rgba(148,163,184,.1)',
      display: 'grid',
      gap: 5
    }
  }, (of.imbalances || []).slice(-2).map((imb, i) => /*#__PURE__*/React.createElement("div", {
    key: 'imb-' + i,
    style: {
      fontSize: 11.5,
      color: imb.type === 'bid' ? '#34d399' : '#f87171',
      display: 'flex',
      alignItems: 'center',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bolt",
    style: {
      fontSize: 10
    }
  }), /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("b", null, "D\xE9s\xE9quilibre (Imbalance) ", imb.type === 'bid' ? 'Acheteur' : 'Vendeur', " :"), " ", imb.detail))), (of.absorption || []).slice(-2).map((abs, i) => /*#__PURE__*/React.createElement("div", {
    key: 'abs-' + i,
    style: {
      fontSize: 11.5,
      color: '#fbbf24',
      display: 'flex',
      alignItems: 'center',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-hand-holding-dollar",
    style: {
      fontSize: 10
    }
  }), /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("b", null, "Absorption institutionnelle d\xE9tect\xE9e :"), " ", abs.detail)))));
}

// ── Modale de Connexion Broker Deriv (API Token + App ID) ───────────────
function DerivPortfolio({
  account,
  enabled
}) {
  const h = React.createElement;
  const [snapshot, setSnapshot] = useState(null),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const load = async () => {
    setBusy(true);
    setErr('');
    setSnapshot(null);
    try {
      const r = await lireJsonApi(await api('/deriv/portfolio'), 'Portefeuille Deriv');
      if (r.account?.loginid !== account.loginid || r.account?.isVirtual !== true) throw Error('Compte démo incohérent');
      if (mounted.current) setSnapshot(r);
    } catch (e) {
      if (mounted.current) setErr(e.message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const format = (n, c) => Number.isFinite(n) ? n.toFixed(2) + ' ' + c : '—';
  return h('section', {
    className: 'broker-portfolio'
  }, h('div', {
    className: 'broker-title'
  }, h('strong', null, 'Portefeuille du courtier'), h('span', null, 'LECTURE SEULE')), h('p', null, 'Positions Options ouvertes sur le compte démo. Aucun achat, vente ou ordre automatique.'), h('button', {
    className: 'btn sm',
    type: 'button',
    disabled: busy || !enabled || account?.isVirtual !== true,
    onClick: load
  }, busy ? 'Vérification…' : 'Lire les positions démo'), account?.isVirtual !== true && h('p', null, 'Associez un compte démo pour consulter son portefeuille.'), err && h('p', {
    role: 'alert',
    className: 'research-error'
  }, err), snapshot && h('div', null, h('div', {
    className: 'broker-summary'
  }, h('strong', null, format(snapshot.account.balance, snapshot.account.currency)), h('span', null, snapshot.contracts.length + ' position(s) ouverte(s)')), h('small', null, 'Vérifié : ' + new Date(snapshot.verifiedAt).toLocaleString()), snapshot.contracts.length ? h('div', {
    className: 'research-table-wrap'
  }, h('table', {
    className: 'research-table'
  }, h('thead', null, h('tr', null, ...['Instrument', 'Type', 'Prix acheté', 'Payout'].map(x => h('th', {
    key: x
  }, x)))), h('tbody', null, ...snapshot.contracts.map(c => h('tr', {
    key: c.id
  }, h('td', null, c.symbol), h('td', null, c.type), h('td', null, format(c.buyPrice, c.currency)), h('td', null, format(c.payout, c.currency))))))) : h('p', null, 'Aucune position ouverte.')));
}
function DerivModal({
  ouvert,
  onClose,
  onRefresh
}) {
  const [appId, setAppId] = useState('');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [chargement, setChargement] = useState(false);
  const [statut, setStatut] = useState(null);
  const [message, setMessage] = useState('');
  const [erreur, setErreur] = useState('');
  const rafraichirStatut = useCallback(async () => {
    try {
      const res = await (await api('/deriv/status')).json();
      if (res.success) {
        setStatut(res);
        if (res.connecte && res.appId && String(res.appId) !== '1089') setAppId(String(res.appId));
        if (onRefresh) onRefresh(res);
      }
    } catch {}
  }, [onRefresh]);
  useEffect(() => {
    if (ouvert) {
      rafraichirStatut();
      setMessage('');
      setErreur('');
    }
  }, [ouvert, rafraichirStatut]);
  if (!ouvert) return null;
  const handleConnecter = async e => {
    e.preventDefault();
    if (!token.trim()) {
      setErreur('Renseignez votre Token API Deriv.');
      return;
    }
    setChargement(true);
    setErreur('');
    setMessage('');
    try {
      const res = await (await api('/deriv/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          appId: appId.trim(),
          apiToken: token.trim()
        })
      })).json();
      if (res.success) {
        setMessage(res.message || 'Compte Deriv connecté avec succès !');
        setToken('');
        await rafraichirStatut();
      } else {
        setErreur(res.error || 'Échec de connexion à Deriv.');
      }
    } catch (err) {
      setErreur(err.message || 'Erreur réseau.');
    } finally {
      setChargement(false);
    }
  };
  const handleDeconnecter = async () => {
    setChargement(true);
    try {
      await lireJsonApi(await api('/deriv/disconnect', {
        method: 'POST'
      }), 'Déconnexion Deriv');
      setStatut(null);
      setMessage('Compte Deriv déconnecté.');
      await rafraichirStatut();
    } catch (err) {
      setErreur(err.message);
    } finally {
      setChargement(false);
    }
  };
  const handleActualiserSolde = async () => {
    setChargement(true);
    try {
      const res = await (await api('/deriv/balance')).json();
      if (res.success && res.account) {
        setStatut(prev => ({
          ...prev,
          account: res.account
        }));
        setMessage('Solde actualisé en direct depuis Deriv !');
        if (onRefresh) onRefresh({
          ...statut,
          account: res.account
        });
      } else {
        setErreur(res.error || 'Erreur lors de l\'actualisation');
      }
    } catch (err) {
      setErreur(err.message);
    } finally {
      setChargement(false);
    }
  };
  const acc = statut && statut.account;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      position: 'fixed',
      inset: 0,
      zIndex: 10000,
      background: 'rgba(0,0,0,0.82)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      width: '100%',
      maxWidth: 540,
      maxHeight: '90vh',
      display: 'flex',
      flexDirection: 'column',
      padding: 0,
      overflow: 'hidden',
      boxShadow: '0 25px 50px rgba(0,0,0,.95)',
      border: '1px solid rgba(56,189,248,.35)',
      borderRadius: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '14px 18px',
      borderBottom: '1px solid ' + TT.line,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      background: 'rgba(15,23,42,.85)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      width: 34,
      height: 34,
      borderRadius: 8,
      background: '#ef4444',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: '#fff',
      fontSize: 16
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plug"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 14,
      color: '#fff'
    }
  }, "Connexion Broker Deriv"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--muted)'
    }
  }, "Indices synth\xE9tiques et Forex \xB7 horaires selon instrument"))), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: onClose
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-xmark"
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '18px 20px',
      overflowY: 'auto',
      display: 'grid',
      gap: 16
    }
  }, message && /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '9px 12px',
      borderRadius: 8,
      background: 'rgba(34,211,138,.12)',
      border: '1px solid rgba(34,211,138,.3)',
      color: '#34d399',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-check-circle",
    style: {
      marginRight: 7
    }
  }), message), erreur && /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '9px 12px',
      borderRadius: 8,
      background: 'rgba(244,63,94,.12)',
      border: '1px solid rgba(244,63,94,.3)',
      color: '#f43f5e',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 7
    }
  }), erreur), statut && statut.connecte && acc ? /*#__PURE__*/React.createElement("div", {
    style: {
      background: 'rgba(15,23,42,.65)',
      border: '1px solid rgba(56,189,248,.3)',
      borderRadius: 10,
      padding: '16px 18px',
      display: 'grid',
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: acc.isVirtual ? 'rgba(245,158,11,.15)' : 'rgba(34,211,138,.15)',
      color: acc.isVirtual ? '#fbbf24' : '#34d399',
      border: `1px solid ${acc.isVirtual ? 'rgba(245,158,11,.3)' : 'rgba(34,211,138,.3)'}`,
      fontSize: 11,
      fontWeight: 800
    }
  }, acc.isVirtual ? 'COMPTE DÉMO (VR)' : 'COMPTE RÉEL (CR)'), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--dim)',
      fontFamily: 'monospace'
    }
  }, "ID : ", /*#__PURE__*/React.createElement("b", null, acc.loginid))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'flex-end',
      borderBottom: '1px solid ' + TT.line,
      paddingBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--muted)',
      textTransform: 'uppercase',
      letterSpacing: '.04em'
    }
  }, "Dernier solde v\xE9rifi\xE9"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 26,
      fontWeight: 900,
      color: '#38bdf8',
      fontVariantNumeric: 'tabular-nums',
      marginTop: 2
    }
  }, "$", Number(acc.balance).toFixed(2), " ", /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 14,
      color: '#94a3b8'
    }
  }, acc.currency))), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    style: {
      padding: '6px 12px',
      fontSize: 11
    },
    onClick: handleActualiserSolde,
    disabled: chargement
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas fa-rotate ${chargement ? 'fa-spin' : ''}`,
    style: {
      marginRight: 6
    }
  }), "Actualiser")), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--dim)',
      display: 'grid',
      gap: 4
    }
  }, acc.email && /*#__PURE__*/React.createElement("div", null, "Email li\xE9 : ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#e2e8f0'
    }
  }, acc.email)), /*#__PURE__*/React.createElement("div", null, "Token actif : ", /*#__PURE__*/React.createElement("span", {
    style: {
      fontFamily: 'monospace',
      color: '#94a3b8'
    }
  }, statut.tokenMasque)), /*#__PURE__*/React.createElement("div", null, "App ID : ", /*#__PURE__*/React.createElement("span", {
    style: {
      fontFamily: 'monospace',
      color: '#94a3b8'
    }
  }, statut.appId))), /*#__PURE__*/React.createElement(DerivPortfolio, {
    key: acc.loginid,
    account: acc,
    enabled: !chargement
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'flex-end',
      marginTop: 6
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn sm ghost",
    style: {
      color: '#f43f5e',
      borderColor: 'rgba(244,63,94,.4)'
    },
    onClick: handleDeconnecter,
    disabled: chargement
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-link-slash",
    style: {
      marginRight: 6
    }
  }), "D\xE9connecter ce compte"))) :
  /*#__PURE__*/
  /* Formulaire de connexion */
  React.createElement("form", {
    onSubmit: handleConnecter,
    style: {
      display: 'grid',
      gap: 14
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'block',
      fontSize: 11.5,
      fontWeight: 700,
      color: '#e2e8f0',
      marginBottom: 5
    }
  }, "1. Deriv App ID"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      width: '100%',
      fontFamily: 'monospace'
    },
    placeholder: "Votre App ID Deriv (ex: 1089)",
    value: appId,
    onChange: e => setAppId(e.target.value)
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)',
      marginTop: 4
    }
  }, "Renseignez votre App ID enregistr\xE9 sur developers.deriv.com (ou ", /*#__PURE__*/React.createElement("b", null, "1089"), " pour tester).")), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 5
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 11.5,
      fontWeight: 700,
      color: '#e2e8f0'
    }
  }, "2. Token API Deriv"), /*#__PURE__*/React.createElement("a", {
    href: "https://app.deriv.com/account/api-token",
    target: "_blank",
    rel: "noopener noreferrer",
    style: {
      fontSize: 11,
      color: '#38bdf8',
      textDecoration: 'none'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-external-link-alt",
    style: {
      marginRight: 4
    }
  }), "Cr\xE9er mon Token Deriv")), /*#__PURE__*/React.createElement("div", {
    style: {
      position: 'relative'
    }
  }, /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      width: '100%',
      paddingRight: 38,
      fontFamily: 'monospace'
    },
    type: showToken ? 'text' : 'password',
    placeholder: "Colle ton token API Deriv ici (ex: a1b2c3d4e5f6)",
    value: token,
    onChange: e => setToken(e.target.value)
  }), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    style: {
      position: 'absolute',
      right: 4,
      top: 4,
      padding: '4px 8px',
      color: 'var(--dim)'
    },
    onClick: () => setShowToken(!showToken)
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${showToken ? 'fa-eye-slash' : 'fa-eye'}`
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)',
      marginTop: 4
    }
  }, "Dans votre compte Deriv : ", /*#__PURE__*/React.createElement("b", null, "Param\xE8tres > API Token"), " (cochez Read / Trade). Compte D\xE9mo (VRTC) recommand\xE9.")), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 6
    }
  }, /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "btn primary",
    style: {
      width: '100%',
      padding: '10px 16px',
      fontSize: 13,
      justifyContent: 'center'
    },
    disabled: chargement
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${chargement ? 'fa-spinner fa-spin' : 'fa-plug'}`,
    style: {
      marginRight: 8
    }
  }), chargement ? 'Vérification et connexion en cours…' : 'Connecter mon compte Deriv'))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '12px 14px',
      borderRadius: 8,
      background: 'rgba(56,189,248,.05)',
      border: '1px solid rgba(56,189,248,.15)',
      fontSize: 11.5,
      color: '#94a3b8'
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#38bdf8',
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      marginBottom: 4
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-shield-halved"
  }), "S\xE9curit\xE9 & Confidentialit\xE9"), "Votre API Token est chiffr\xE9 c\xF4t\xE9 serveur (AES-256-GCM) et utilis\xE9 via WebSocket Deriv v3. Ne partagez jamais votre token."))));
}

// ── Historique des signaux (confirmés / rejetés / expirés) ───────────────
function SignalHistory({
  journal
}) {
  const RES = {
    tp1: {
      l: 'OBJ 1',
      tone: 'ok'
    },
    tp2: {
      l: 'OBJ 2',
      tone: 'ok'
    },
    sl: {
      l: 'STOP',
      tone: 'bad'
    },
    be: {
      l: 'BE',
      tone: 'neu'
    },
    expire: {
      l: 'EXPIRÉ',
      tone: 'neu'
    },
    ouvert: {
      l: 'OUVERT',
      tone: 'info'
    }
  };
  const liste = (journal || []).slice(0, 20);
  return /*#__PURE__*/React.createElement("details", {
    className: "panel",
    style: {
      padding: '13px 15px',
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("summary", {
    style: {
      cursor: 'pointer',
      fontSize: 12.5,
      fontWeight: 700
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-clock-rotate-left",
    style: {
      marginRight: 8,
      color: TT.info
    }
  }), "Historique des signaux (", liste.length, ")"), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 9
    }
  }, liste.length === 0 ? /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, "Aucun signal enregistr\xE9. Le journal se remplit \xE0 chaque signal confirm\xE9 ou \xE0 surveiller.") : /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 4
    }
  }, liste.map((s, i) => {
    const r = RES[s.resultat] || RES.ouvert;
    const achat = s.sens === 'long';
    return /*#__PURE__*/React.createElement("div", {
      key: i,
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        fontSize: 11.5,
        padding: '4px 0',
        borderBottom: '1px solid ' + TT.line
      }
    }, /*#__PURE__*/React.createElement("b", {
      style: {
        color: achat ? TT.ok : TT.bad,
        minWidth: 46
      }
    }, achat ? 'ACHAT' : 'VENTE'), /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#dbe4f0',
        minWidth: 76
      }
    }, s.symbol || '—'), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--muted)',
        flex: 1,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap'
      }
    }, s.nom || s.id || ''), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)',
        fontVariantNumeric: 'tabular-nums'
      }
    }, s.entree !== undefined ? ttFmt(s.entree) : ''), /*#__PURE__*/React.createElement(TtPill, {
      tone: r.tone
    }, r.l));
  }))));
}

/* ══════════════ PLANS D'ATTENTE + CERVEAU ══════════════ */
// Trois choses que le système calculait sans jamais les montrer à l'écran :
//   - les plans d'attente (« SI le prix revient à X ET confirme, ALORS … ») ;
//   - l'alignement H4 + D1 qui autorise ou interdit un plan ;
//   - les seuils appris et les shadow runs en cours.
// Lecture seule : aucun plan n'est exécuté ici.
const PLAN_DIR = {
  long: 'ACHAT',
  short: 'VENTE'
};
function PlansAttente({
  symbol
}) {
  const [plans, setPlans] = useState([]);
  const [alig, setAlig] = useState(null);
  const [cerveau, setCerveau] = useState(null);
  const [err, setErr] = useState('');
  const [ouvert, setOuvert] = useState(true);
  useEffect(() => {
    let vivant = true;
    const charger = async () => {
      try {
        const appels = [api('/scenarios?statut=en_attente&limite=10'), api('/apprentissage/shadow')];
        if (symbol) appels.push(api('/alignement?symbol=' + encodeURIComponent(symbol)));
        const rep = await Promise.all(appels);
        const dPlans = await rep[0].json();
        const dCer = await rep[1].json();
        if (!vivant) return;
        if (dPlans.success) setPlans(Array.isArray(dPlans.scenarios) ? dPlans.scenarios : []);
        if (dCer.success) setCerveau(dCer);
        if (rep[2]) {
          const dAl = await rep[2].json();
          if (vivant && dAl.success) setAlig(dAl);else if (vivant) setAlig(null);
        } else setAlig(null);
        setErr('');
      } catch (e) {
        if (vivant) setErr(e.message || 'lecture impossible');
      }
    };
    charger();
    const t = setInterval(charger, 60000);
    return () => {
      vivant = false;
      clearInterval(t);
    };
  }, [symbol]);
  const reste = iso => {
    const ms = Date.parse(iso) - Date.now();
    if (!Number.isFinite(ms)) return '—';
    if (ms <= 0) return 'échu';
    const m = Math.round(ms / 60000);
    return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
  };
  const enR = (s, niveau) => {
    const risque = Math.abs(Number(s.niveauEntree) - Number(s.stop));
    if (!(risque > 0) || !Number.isFinite(Number(niveau))) return '—';
    const r = (Number(niveau) - Number(s.niveauEntree)) * (s.direction === 'long' ? 1 : -1) / risque;
    return `${r >= 0 ? '+' : ''}${r.toFixed(2)} R`;
  };
  const seuils = cerveau && cerveau.seuils || {};
  const shadow = cerveau && cerveau.shadow || [];
  const aligne = alig && alig.aligne === true;
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 0,
      marginBottom: 12,
      overflow: 'hidden'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      padding: '11px 15px',
      borderBottom: ouvert ? '1px solid ' + TT.line : 'none',
      flexWrap: 'wrap',
      cursor: 'pointer'
    },
    onClick: () => setOuvert(v => !v)
  }, /*#__PURE__*/React.createElement(TtLabel, {
    style: {
      margin: 0
    }
  }, "Plans d'attente"), /*#__PURE__*/React.createElement(TtPill, {
    tone: plans.length ? 'info' : 'neu'
  }, plans.length, " en attente"), alig && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, "Biais H4/D1 : ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: aligne ? TT.ok : TT.neu
    }
  }, "H4 ", alig.H4, " \xB7 D1 ", alig.D1), aligne ? ' — aligné ' + alig.direction : ' — aucun trade autorisé'), /*#__PURE__*/React.createElement("span", {
    style: {
      marginLeft: 'auto',
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, "seuils v", seuils.version || '?', " \xB7 TP1 ", seuils.tp1_r ?? 1.27, " R / TP2 ", seuils.tp2_r ?? 2, " R", shadow.length ? ` · ${shadow.length} shadow` : '', ' · ', /*#__PURE__*/React.createElement("i", {
    className: `fas fa-chevron-${ouvert ? 'up' : 'down'}`
  }))), ouvert && /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '10px 15px 12px'
    }
  }, err && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: TT.bad,
      marginBottom: 8
    }
  }, err), plans.length === 0 ? /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, "Aucun plan conditionnel en attente. Le g\xE9n\xE9rateur n'en produit que si la structure mesur\xE9e le permet : zone intacte, ATR disponible, sens compatible avec l'alignement H4/D1.") : /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 3
    }
  }, plans.map(s => {
    const achat = s.direction === 'long';
    return /*#__PURE__*/React.createElement("div", {
      key: s.id,
      style: {
        display: 'grid',
        gridTemplateColumns: '58px 84px repeat(4, minmax(64px, 1fr)) 62px',
        gap: 6,
        alignItems: 'center',
        fontSize: 11.5,
        padding: '4px 0',
        borderBottom: '1px solid ' + TT.line
      }
    }, /*#__PURE__*/React.createElement("b", {
      style: {
        color: achat ? TT.ok : TT.bad
      }
    }, PLAN_DIR[s.direction] || s.direction), /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#dbe4f0'
      }
    }, s.instrument), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--muted)'
      },
      title: "niveau d'entr\xE9e"
    }, ttFmt(s.niveauEntree)), /*#__PURE__*/React.createElement("span", {
      style: {
        color: TT.bad,
        fontVariantNumeric: 'tabular-nums'
      },
      title: "stop"
    }, ttFmt(s.stop)), /*#__PURE__*/React.createElement("span", {
      style: {
        color: TT.ok,
        fontVariantNumeric: 'tabular-nums'
      },
      title: "objectif 1"
    }, ttFmt(s.tp1), " ", /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)'
      }
    }, enR(s, s.tp1))), /*#__PURE__*/React.createElement("span", {
      style: {
        color: TT.ok,
        fontVariantNumeric: 'tabular-nums'
      },
      title: "objectif 2"
    }, ttFmt(s.tp2), " ", /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)'
      }
    }, enR(s, s.tp2))), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)',
        textAlign: 'right'
      },
      title: "expiration"
    }, reste(s.expireAt)));
  }), plans[0] && Array.isArray(plans[0].preuves) && plans[0].preuves.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      marginTop: 6
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-info",
    style: {
      marginRight: 6
    }
  }), "Pourquoi : ", plans[0].preuves.join(' · '))), shadowsListe(shadow)));
}
function shadowsListe(shadow) {
  if (!shadow || !shadow.length) return null;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 9,
      borderTop: '1px solid ' + TT.line,
      paddingTop: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--muted)',
      marginBottom: 4
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-flask",
    style: {
      marginRight: 6,
      color: TT.info
    }
  }), "R\xE9glages en shadow run (test\xE9s 3 jours avant promotion)"), shadow.map(c => /*#__PURE__*/React.createElement("div", {
    key: c.id,
    style: {
      display: 'flex',
      gap: 8,
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#93c5fd',
      minWidth: 210
    }
  }, c.parametre), /*#__PURE__*/React.createElement("span", null, "\u2192 ", String(c.valeur)), /*#__PURE__*/React.createElement("span", null, "\xB7 promotion possible le ", String(c.applicable_at).slice(0, 10)))));
}

/* ══════════════════════════ ÉCRAN DIRECT ══════════════════════════ */

/* ══════════════ GESTION DES POSITIONS (couche L6) ══════════════ */
// Ce que le système ne montrait nulle part : les positions OUVERTES et ce qu'il
// faudrait en faire, chiffré — où déplacer le stop, quelle part fermer à quel
// niveau, depuis combien de temps la position traîne sans atteindre TP1.
// Lecture seule : rien n'est appliqué ici, aucune position n'est fermée.
function PositionsGestion() {
  const [etat, setEtat] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const charger = useCallback(async () => {
    setBusy(true);
    try {
      const r = await api('/positions');
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setEtat(d);
      setErr('');
    } catch (e) {
      setErr(e.message || 'lecture impossible');
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    charger();
    const t = setInterval(charger, 30000);
    return () => clearInterval(t);
  }, [charger]);
  const positions = etat && etat.positions || [];
  const total = etat ? etat.total : null;
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 0,
      marginBottom: 12,
      overflow: 'hidden'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      padding: '12px 15px',
      borderBottom: '1px solid ' + TT.line,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement(TtLabel, {
    style: {
      margin: 0
    }
  }, "Gestion des positions"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, total === null ? 'lecture…' : total === 0 ? 'aucune position ouverte' : `${total} position${total > 1 ? 's' : ''} ouverte${total > 1 ? 's' : ''}`), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: charger,
    disabled: busy
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${busy ? 'fa-circle-notch fa-spin' : 'fa-rotate'}`
  }), "Rafra\xEEchir")), err && /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '10px 15px',
      fontSize: 12.5,
      color: TT.bad
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 8
    }
  }), err), !err && total === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '14px 15px',
      fontSize: 12.5,
      color: 'var(--muted)',
      lineHeight: 1.55
    }
  }, "Rien \xE0 g\xE9rer : aucune position ouverte. D\xE8s qu'un signal du journal passe en position, son plan appara\xEEt ici \u2014 stop cible (breakeven puis trailing 1,5 ATR), partiels TP1 50 % / TP2 30 % / runner 20 %, et invalidation temporelle \xE0 3 h sans TP1."), !err && positions.map((p, i) => {
    const plan = p.plan || null;
    const long = p.sens === 'long';
    const col = !p.evaluable ? TT.neu : (p.rEnCours || 0) >= 0 ? TT.ok : TT.bad;
    const stopChange = plan && plan.stopCible !== null && plan.stopCible !== plan.stopActuel;
    return /*#__PURE__*/React.createElement("div", {
      key: (p.cle || '') + i,
      style: {
        padding: '12px 15px',
        borderTop: i ? '1px solid ' + TT.line : 'none'
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        flexWrap: 'wrap'
      }
    }, /*#__PURE__*/React.createElement(TtPill, {
      tone: long ? 'ok' : 'bad'
    }, long ? 'ACHAT' : 'VENTE'), /*#__PURE__*/React.createElement("b", {
      style: {
        fontSize: 13.5
      }
    }, p.symbol || '—', " ", /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)',
        fontWeight: 500
      }
    }, "\xB7 ", p.timeframe || '—')), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 12,
        color: 'var(--muted)'
      }
    }, "entr\xE9e ", ttFmt(p.entree), " \xB7 stop ", ttFmt(p.stop)), /*#__PURE__*/React.createElement("span", {
      style: {
        flex: '1 1 auto'
      }
    }), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 14,
        fontWeight: 800,
        color: col,
        fontVariantNumeric: 'tabular-nums'
      }
    }, p.evaluable ? `${p.rEnCours > 0 ? '+' : ''}${p.rEnCours} R` : 'non évaluable')), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11.5,
        color: 'var(--muted)',
        marginTop: 5
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-code-branch",
      style: {
        marginRight: 6,
        opacity: .7
      }
    }), p.nom || 'signal sans nom', ' · ', p.strategie ? /*#__PURE__*/React.createElement(React.Fragment, null, "strat\xE9gie ", /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--txt)'
      }
    }, p.strategie)) : /*#__PURE__*/React.createElement(React.Fragment, null, "aucune strat\xE9gie enregistr\xE9e \u2014 moteur ", /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--txt)'
      }
    }, p.source === 'motif' ? 'patterns graphiques' : p.source === 'structure' ? 'structure de marché' : p.source || 'inconnu')), p.concept && /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)'
      }
    }, " \xB7 ", p.concept)), !p.evaluable && /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 12,
        color: 'var(--dim)',
        marginTop: 6
      }
    }, p.motif || 'position non évaluable', " \u2014 aucune consigne invent\xE9e."), p.evaluable && plan && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'grid',
        gap: 6,
        marginTop: 9,
        gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))'
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        border: '1px solid ' + TT.line,
        borderRadius: 10,
        padding: '8px 10px'
      }
    }, /*#__PURE__*/React.createElement(TtLabel, {
      style: {
        margin: 0
      }
    }, "Stop"), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 13,
        marginTop: 2,
        fontVariantNumeric: 'tabular-nums'
      }
    }, ttFmt(plan.stopActuel), stopChange && /*#__PURE__*/React.createElement(React.Fragment, null, " ", /*#__PURE__*/React.createElement("i", {
      className: "fas fa-arrow-right",
      style: {
        fontSize: 10,
        margin: '0 4px'
      }
    }), /*#__PURE__*/React.createElement("b", {
      style: {
        color: TT.warn
      }
    }, ttFmt(plan.stopCible)))), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: 'var(--dim)',
        marginTop: 2
      }
    }, plan.motifStop)), /*#__PURE__*/React.createElement("div", {
      style: {
        border: '1px solid ' + TT.line,
        borderRadius: 10,
        padding: '8px 10px'
      }
    }, /*#__PURE__*/React.createElement(TtLabel, {
      style: {
        margin: 0
      }
    }, "Partiels"), (plan.partiels || []).map((x, k) => /*#__PURE__*/React.createElement("div", {
      key: k,
      style: {
        fontSize: 11.5,
        marginTop: 2,
        color: x.atteint ? TT.ok : 'var(--muted)',
        fontVariantNumeric: 'tabular-nums'
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: `fas ${x.atteint ? 'fa-circle-check' : 'fa-circle'}`,
      style: {
        fontSize: 9,
        marginRight: 5
      }
    }), x.niveau, " ", x.pct, " %", x.prix ? ` @ ${ttFmt(x.prix)}${x.r !== null ? ` (${x.r} R)` : ''}` : ''))), /*#__PURE__*/React.createElement("div", {
      style: {
        border: '1px solid ' + TT.line,
        borderRadius: 10,
        padding: '8px 10px'
      }
    }, /*#__PURE__*/React.createElement(TtLabel, {
      style: {
        margin: 0
      }
    }, "Invalidation"), plan.invalidationTemporelle ? /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 13,
        marginTop: 2,
        color: plan.invalidationTemporelle.depassee ? TT.bad : 'var(--txt)',
        fontWeight: plan.invalidationTemporelle.depassee ? 800 : 500
      }
    }, plan.invalidationTemporelle.ageHeures === null ? 'âge inconnu' : `${plan.invalidationTemporelle.ageHeures} h / ${plan.invalidationTemporelle.limiteHeures} h`), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: 'var(--dim)',
        marginTop: 2
      }
    }, plan.invalidationTemporelle.motif)) : /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11.5,
        color: 'var(--dim)'
      }
    }, "\u2014"))), /*#__PURE__*/React.createElement("div", {
      style: {
        marginTop: 8,
        display: 'grid',
        gap: 4
      }
    }, (p.recommandations || []).map((r, k) => /*#__PURE__*/React.createElement("div", {
      key: k,
      style: {
        fontSize: 12,
        color: 'var(--muted)'
      }
    }, /*#__PURE__*/React.createElement("span", {
      className: "tag",
      style: {
        marginRight: 7
      }
    }, r.action), r.motif)), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10.5,
        color: 'var(--dim)',
        marginTop: 2
      }
    }, "Lecture seule : le stop n'est jamais d\xE9plac\xE9 et aucune position n'est ferm\xE9e par cette page."))));
  }));
}
function AgentBriefingCard() {
  const [briefing, setBriefing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [masque, setMasque] = useState(false);
  const [deplie, setDeplie] = useState(false);
  useEffect(() => {
    api('/recap/du-jour').then(r => r.ok ? r.json() : null).then(d => {
      if (d && d.success) setBriefing(d);
    }).catch(() => {});
  }, []);
  if (masque || !briefing) return null;
  const envoyerTelegram = async () => {
    setBusy(true);
    setMsg('');
    try {
      const res = await (await api('/recap/envoyer-telegram', {
        method: 'POST'
      })).json();
      if (res.success) setMsg('✅ Briefing envoyé avec succès sur Telegram !');else setMsg('⚠️ ' + (res.error || 'Échec'));
    } catch {
      setMsg('❌ Erreur réseau');
    } finally {
      setBusy(false);
      setTimeout(() => setMsg(''), 4500);
    }
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '12px 16px',
      marginBottom: 12,
      background: 'linear-gradient(135deg, rgba(30,58,138,.22) 0%, rgba(15,23,42,.45) 100%)',
      borderColor: 'rgba(59,130,246,.35)',
      position: 'relative'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 20
    }
  }, "\u2600\uFE0F"), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13.5,
      color: '#93c5fd'
    }
  }, "Briefing Matinal & R\xE9capitulatif du Jour"), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(59,130,246,.15)',
      color: '#60a5fa',
      fontSize: 10
    }
  }, "IA Autonome")), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--muted)'
    }
  }, "Positions ouvertes, gestion du risque et sessions de march\xE9"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setDeplie(d => !d),
    style: {
      fontSize: 11
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${deplie ? 'fa-chevron-up' : 'fa-chevron-down'}`
  }), deplie ? 'Masquer texte' : 'Lire le récap'), briefing.telegramConfigure ? /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    onClick: envoyerTelegram,
    disabled: busy,
    style: {
      background: '#2563eb',
      color: '#fff',
      fontSize: 11.5
    },
    title: "Recevoir ce r\xE9capitulatif sur Telegram"
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
    className: "fab fa-telegram"
  }), " Envoyer sur Telegram")) : /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(148,163,184,.12)',
      color: 'var(--dim)',
      fontSize: 10.5
    },
    title: "Configurez votre jeton Telegram dans l'onglet Alertes pour recevoir les briefings du matin"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fab fa-telegram"
  }), " Telegram non li\xE9"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setMasque(true),
    title: "Fermer ce bandeau",
    style: {
      padding: '4px 8px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-xmark"
  })))), msg && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8,
      fontSize: 12,
      fontWeight: 600,
      color: msg.startsWith('✅') ? '#34d399' : '#f87171'
    }
  }, msg), deplie && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 12,
      lineHeight: 1.6,
      color: 'var(--text)',
      background: 'rgba(0,0,0,.35)',
      padding: '12px 14px',
      borderRadius: 8,
      border: '1px solid rgba(148,163,184,.15)',
      whiteSpace: 'pre-wrap'
    }
  }, String(briefing.texte || '').replace(/<\/?(?:b|i|code)>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    '#39': "'"
  })[k])));
}

// ── Modale des Raccourcis Clavier Pro ──────────────────────────────────
function RaccourcisModal({
  ouvert,
  onClose
}) {
  if (!ouvert) return null;
  const touches = [{
    cat: 'Trading & Ordres',
    list: [{
      t: 'B',
      desc: "Exécuter l'ordre ACHAT (BUY) ou Démo"
    }, {
      t: 'S',
      desc: "Exécuter l'ordre VENTE (SELL) ou Démo"
    }, {
      t: 'D',
      desc: "Ouvrir le panneau Broker Deriv (Token & Solde)"
    }, {
      t: 'C',
      desc: "Ouvrir le catalogue des marchés et instruments"
    }]
  }, {
    cat: 'Unités de Temps (UT)',
    list: [{
      t: '1',
      desc: "Passer à l'unité 1 minute (M1)"
    }, {
      t: '2',
      desc: "Passer à l'unité 5 minutes (M5)"
    }, {
      t: '3',
      desc: "Passer à l'unité 15 minutes (M15)"
    }, {
      t: '4',
      desc: "Passer à l'unité 1 heure (H1)"
    }, {
      t: '5',
      desc: "Passer à l'unité 4 heures (H4)"
    }]
  }, {
    cat: 'Système & Confort',
    list: [{
      t: 'M',
      desc: "Couper ou activer le son des alertes et ordres"
    }, {
      t: 'R',
      desc: "Rafraîchir les cotations et l'analyse"
    }, {
      t: 'Échap',
      desc: "Fermer les fenêtres modales et menus"
    }]
  }];
  return /*#__PURE__*/React.createElement("div", {
    style: {
      position: 'fixed',
      inset: 0,
      zIndex: 9999,
      background: 'rgba(0,0,0,0.82)',
      backdropFilter: 'blur(8px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      width: '100%',
      maxWidth: 540,
      maxHeight: '85vh',
      overflow: 'hidden',
      padding: 0,
      display: 'flex',
      flexDirection: 'column',
      boxShadow: '0 20px 40px rgba(0,0,0,.9)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '14px 18px',
      borderBottom: '1px solid ' + TT.line,
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      background: 'rgba(15,23,42,.8)'
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 15,
      color: '#fff'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-keyboard",
    style: {
      marginRight: 8,
      color: '#38bdf8'
    }
  }), "Raccourcis Clavier Pro"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--muted)',
      marginTop: 2
    }
  }, "Naviguez et tradez \xE0 la vitesse d'un terminal institutionnel")), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: onClose
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-xmark"
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '16px 18px',
      overflowY: 'auto',
      display: 'grid',
      gap: 16
    }
  }, touches.map(cat => /*#__PURE__*/React.createElement("div", {
    key: cat.cat
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      fontWeight: 800,
      textTransform: 'uppercase',
      color: '#38bdf8',
      letterSpacing: '.06em',
      marginBottom: 8
    }
  }, cat.cat), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 6
    }
  }, cat.list.map(it => /*#__PURE__*/React.createElement("div", {
    key: it.t,
    style: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '6px 10px',
      borderRadius: 6,
      background: 'rgba(148,163,184,.05)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: '#e2e8f0'
    }
  }, it.desc), /*#__PURE__*/React.createElement("kbd", {
    style: {
      padding: '2px 8px',
      borderRadius: 4,
      background: '#1e293b',
      border: '1px solid #475569',
      color: '#38bdf8',
      fontSize: 11,
      fontWeight: 800,
      boxShadow: '0 2px 0 #0f172a'
    }
  }, it.t))))))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '10px 18px',
      borderTop: '1px solid ' + TT.line,
      textAlign: 'right',
      background: 'rgba(15,23,42,.8)'
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: onClose
  }, "Compris"))));
}

// ── Bandeau Screener Multi-Marchés (Ruban des Marchés Actifs) ───────────
function MarketScreenerBar({
  actifs,
  currentSymbol,
  onSelect
}) {
  if (!actifs || actifs.length === 0) return null;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      overflowX: 'auto',
      padding: '4px 2px 8px',
      marginBottom: 10,
      scrollbarWidth: 'thin'
    }
  }, actifs.map(act => {
    const estActif = act.symbol === currentSymbol;
    const isGold = act.symbol.includes('XAU');
    const isDeriv = act.symbol.startsWith('R_') || act.symbol.includes('BOOM') || act.symbol.includes('CRASH');
    const isForex = act.symbol.startsWith('frx') && !isGold;
    const icon = isGold ? 'fa-coins' : isDeriv ? 'fa-bolt' : isForex ? 'fa-globe' : 'fa-chart-simple';
    const iconCol = isGold ? '#fbbf24' : isDeriv ? '#38bdf8' : '#34d399';
    return /*#__PURE__*/React.createElement("div", {
      key: act.symbol,
      onClick: () => onSelect(act.symbol, act.provider, act.tf),
      style: {
        flex: '0 0 auto',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '6px 12px',
        borderRadius: 8,
        cursor: 'pointer',
        background: estActif ? 'rgba(56,189,248,0.16)' : 'rgba(15,23,42,0.65)',
        border: `1px solid ${estActif ? '#38bdf8' : 'rgba(148,163,184,0.15)'}`,
        transition: 'all .15s ease'
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: `fas ${icon}`,
      style: {
        color: iconCol,
        fontSize: 13
      }
    }), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 12,
        fontWeight: 800,
        color: estActif ? '#38bdf8' : '#f8fafc'
      }
    }, act.label || act.symbol), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 9.5,
        color: 'var(--dim)'
      }
    }, act.providerLabel || act.provider, " \xB7 ", act.tf || '5m')), estActif && /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 9,
        fontWeight: 800,
        padding: '1px 5px',
        borderRadius: 4,
        background: 'rgba(56,189,248,0.25)',
        color: '#38bdf8'
      }
    }, "ACTIF"));
  }));
}

// ── Matrice de Confluence Multi-Timeframe ──────────────────────────────
function MultiTimeframeBar({
  currentTf,
  onSelectTf,
  confluence,
  provider,
  symbol
}) {
  const tfs = ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '1d', ...(window.weeklyDataAvailable?.(provider, symbol) ? ['1w'] : [])];
  const confScore = confluence && Number.isFinite(confluence.score) ? Math.round(confluence.score * 100) : null;
  const sensConf = confluence && confluence.direction ? confluence.direction : null;
  const colSens = sensConf === 'BUY' || sensConf === 'long' ? 'var(--ok)' : sensConf === 'SELL' || sensConf === 'short' ? 'var(--bad)' : 'var(--muted)';
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '7px 12px',
      background: 'var(--panel)',
      borderRadius: 8,
      border: '1px solid var(--border)',
      marginBottom: 8,
      flexWrap: 'wrap',
      gap: 8,
      minWidth: 0,
      maxWidth: '100%',
      boxSizing: 'border-box'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
      minWidth: 0,
      maxWidth: '100%'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      fontWeight: 800,
      textTransform: 'uppercase',
      color: 'var(--dim)',
      marginRight: 4
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-clock",
    style: {
      marginRight: 4
    }
  }), "UT :"), tfs.map(t => {
    const sel = t === currentTf;
    return /*#__PURE__*/React.createElement("button", {
      key: t,
      type: "button",
      "aria-pressed": sel,
      onClick: () => onSelectTf(t),
      className: "btn sm",
      style: {
        padding: '3px 9px',
        fontSize: 11,
        fontWeight: sel ? 800 : 600,
        background: sel ? 'var(--brand)' : 'var(--panel2)',
        color: sel ? 'var(--brand-ink)' : 'var(--txt)',
        borderColor: sel ? 'var(--brand)' : 'var(--border)'
      }
    }, t === '1w' ? 'W1 · données' : t);
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      fontSize: 11,
      flexWrap: 'wrap',
      minWidth: 0,
      maxWidth: '100%'
    }
  }, confScore !== null && /*#__PURE__*/React.createElement("span", {
    style: {
      color: colSens,
      fontWeight: 800
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${sensConf === 'BUY' ? 'fa-arrow-trend-up' : sensConf === 'SELL' ? 'fa-arrow-trend-down' : 'fa-arrows-left-right'}`,
    style: {
      marginRight: 4
    }
  }), "Confluence MTF : ", confScore, "% ", sensConf ? `(${sensConf})` : ''), confluence && confluence.detail && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)',
      fontSize: 10.5
    }
  }, "\xB7 ", confluence.nbAlignes || 0, "/", confluence.detail.length, " unit\xE9s en accord")));
}
function LiveIntelligencePanel({
  symbol,
  tf,
  provider,
  candles,
  tick,
  snapshot,
  offline
}) {
  const [now, setNow] = useState(Date.now);
  const [events, setEvents] = useState([]);
  const scope = useMemo(() => ({
    symbol,
    provider,
    timeframe: tf
  }), [symbol, provider, tf]);
  const api = window.FiveTradeLiveIntelligence;
  const drawings = useMemo(() => window.FiveTradeAutoDraw?.analyze(candles, tf), [candles, tf]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const clock = Math.max(now, tick?.receivedAt || 0, snapshot?.receivedAt || 0);
  const view = api?.inspect({
    scope,
    candles,
    drawings,
    quote: tick ? {
      symbol: tick.symbol,
      provider: tick.provider,
      timeframe: tf,
      price: tick.prix,
      at: tick.t,
      receivedAt: tick.receivedAt
    } : null,
    snapshot,
    offline,
    now: clock
  });
  const eventKey = view ? JSON.stringify([view.stage, view.headline, view.message, view.engine, view.roles.map(x => [x.id, x.aligned, x.motif])]) : '';
  useEffect(() => {
    if (view && api) setEvents(old => api.transition(old, view, clock));
  }, [eventKey]);
  if (!view) return null;
  const fmt = v => Number.isFinite(v) ? v.toLocaleString('fr-FR', {
    maximumFractionDigits: 6
  }) : '—';
  const timer = view.nextClose ? Math.max(0, Math.ceil((view.nextClose - clock) / 1000)) : null;
  const roles = {
    contexte: 'Contexte',
    setup: 'Zone',
    confirmation: 'Confirmation',
    execution: 'Déclenchement',
    refinement: 'Affinement facultatif',
    surveillance: 'Surveillance'
  };
  const stages = {
    detection: 'Détection',
    validation: 'Validation',
    confirmation: 'Confirmation',
    execution: 'Exécution technique'
  };
  return /*#__PURE__*/React.createElement("section", {
    className: "panel",
    "aria-label": "Live Market Intelligence",
    style: {
      padding: 15,
      display: 'grid',
      gap: 12
    }
  }, /*#__PURE__*/React.createElement("header", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 10,
      flexWrap: 'wrap',
      alignItems: 'center'
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    className: "pro-kicker"
  }, "5TRADE COPILOT"), /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '4px 0',
      fontSize: 16
    }
  }, "Analyse en direct"), /*#__PURE__*/React.createElement("small", null, symbol, " \xB7 ", provider, " \xB7 ", window.FiveTradeAutoDraw?.labels[tf] || tf)), /*#__PURE__*/React.createElement("span", {
    className: "badge"
  }, view.stage === 'unavailable' ? 'Flux non vérifié' : view.decisionFresh ? 'Décision actualisée' : 'Observation locale')), /*#__PURE__*/React.createElement("div", {
    "aria-live": "polite",
    style: {
      border: '1px solid var(--border)',
      borderRadius: 10,
      padding: 12
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 16
    }
  }, view.headline), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 13,
      lineHeight: 1.55,
      margin: '8px 0'
    }
  }, view.message), Number.isFinite(view.price) && /*#__PURE__*/React.createElement("small", null, "Prix : ", fmt(view.price), " \xB7 ", view.priceSource), view.closedAt && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, "Derni\xE8re cl\xF4ture v\xE9rifi\xE9e : ", new Date(view.closedAt).toLocaleString('fr-FR')), timer !== null && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Cl\xF4ture de la bougie en cours dans ", Math.floor(timer / 60), " min ", String(timer % 60).padStart(2, '0'), " s. Une cl\xF4ture seule ne suffit pas \xE0 valider une entr\xE9e."), /*#__PURE__*/React.createElement("small", {
    style: {
      color: 'var(--dim)'
    }
  }, "Publication : non \xE9tablie par ce panneau. Aucun ordre d\xE9clench\xE9.")), view.observations.length > 0 && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h4", {
    style: {
      margin: '0 0 8px'
    }
  }, "Rep\xE8res du graphique"), view.observations.map(z => /*#__PURE__*/React.createElement("div", {
    key: z.id,
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 8,
      flexWrap: 'wrap',
      borderBottom: '1px solid var(--border)',
      padding: '8px 0',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", null, z.label), /*#__PURE__*/React.createElement("div", null, fmt(z.low), z.low !== z.high ? ' – ' + fmt(z.high) : '')), /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: 'right'
    }
  }, z.relation, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--dim)'
    }
  }, "Distance : ", fmt(z.distance)))))), view.structural && /*#__PURE__*/React.createElement("div", {
    style: {
      border: '1px solid var(--border)',
      borderRadius: 10,
      padding: 10
    }
  }, /*#__PURE__*/React.createElement("h4", {
    style: {
      margin: '0 0 8px'
    }
  }, "Structure du moteur \xB7 ", window.FiveTradeAutoDraw?.labels[tf] || tf), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Tendance : ", view.structural.trend === 'bullish' ? 'Haussière' : view.structural.trend === 'bearish' ? 'Baissière' : view.structural.trend === 'range' ? 'Latérale' : 'Non établie', " \xB7 Position : ", view.structural.position || 'Non documentée'), view.structural.event && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Derni\xE8re structure rapport\xE9e : ", view.structural.event.type, " \xE0 ", fmt(view.structural.event.level), ". Ce n\u2019est pas n\xE9cessairement une nouvelle cassure."), view.structural.sweeps !== null && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, view.structural.sweeps, " balayage(s) dans le rapport courant."), view.structural.zones.map((z, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      padding: '6px 0',
      borderTop: '1px solid var(--border)',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("b", null, z.label, " \xB7 ", window.FiveTradeAutoDraw?.labels[tf] || tf), " \xB7 ", fmt(z.low), " \u2013 ", fmt(z.high), /*#__PURE__*/React.createElement("div", null, z.insideAtClose ? 'Prix dans la zone à la clôture' : 'Prix hors zone à la clôture', " \xB7 Validit\xE9 strat\xE9gique \xE0 v\xE9rifier")))), view.roles.length > 0 && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h4", {
    style: {
      margin: '0 0 8px'
    }
  }, "Conditions par strat\xE9gie"), view.roles.map(r => /*#__PURE__*/React.createElement("details", {
    key: r.id,
    style: {
      padding: '8px 0',
      borderBottom: '1px solid var(--border)'
    }
  }, /*#__PURE__*/React.createElement("summary", null, snapshot?.selection?.candidates?.find(p => p.id === r.id.replace(/^strat:/, ''))?.titre || r.id, " \xB7 ", r.aligned ? 'Alignement confirmé' : 'Alignement non confirmé'), r.motif && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, r.motif), r.detail.map((d, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'grid',
      gap: 3,
      padding: '6px 0',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("b", null, window.FiveTradeAutoDraw?.labels[d.tf] || d.tf, " \xB7 ", roles[d.role] || d.role), /*#__PURE__*/React.createElement("span", null, d.support ? 'Preuve concordante' : d.neutral ? 'Contexte neutre autorisé' : 'Condition non confirmée', d.reason ? ' · ' + d.reason : '')))))), view.checks?.length > 0 && /*#__PURE__*/React.createElement("details", null, /*#__PURE__*/React.createElement("summary", null, "Contr\xF4les du moteur"), view.checks.map(x => /*#__PURE__*/React.createElement("p", {
    key: x.stage,
    style: {
      fontSize: 12
    }
  }, stages[x.stage], " : ", x.ok ? 'Contrôle satisfait' : 'Non satisfait', x.text ? ' · ' + x.text : '')), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Risque : ", view.risk)), /*#__PURE__*/React.createElement("details", null, /*#__PURE__*/React.createElement("summary", null, "Chronologie de cette session (", events.length, ")"), events.map(x => /*#__PURE__*/React.createElement("div", {
    key: x.at + ':' + x.key,
    style: {
      borderBottom: '1px solid var(--border)',
      padding: '8px 0',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("small", null, new Date(x.at).toLocaleTimeString('fr-FR')), /*#__PURE__*/React.createElement("br", null), /*#__PURE__*/React.createElement("b", null, x.headline), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '4px 0'
    }
  }, x.message)))), /*#__PURE__*/React.createElement("small", {
    style: {
      color: 'var(--dim)'
    }
  }, "Les rep\xE8res locaux ne sont pas des signaux qualifi\xE9s. La chronologie est limit\xE9e \xE0 cette session et n\u2019est pas un journal d\u2019ordres."));
}
function StrategyAlignmentPanel({
  snapshot,
  symbol,
  tf,
  provider
}) {
  const data = snapshot?.symbol === symbol && snapshot?.timeframe === tf && snapshot?.provider === provider ? snapshot : null;
  const rows = Object.entries(data?.confluencesStrategie || {});
  const roles = {
    contexte: 'Contexte',
    setup: 'Zone / préparation',
    confirmation: 'Confirmation',
    execution: 'Entrée',
    refinement: 'Affinement facultatif',
    surveillance: 'Surveillance'
  };
  const direction = d => d === 'BUY' || d === 'BULLISH' ? 'Haussier' : d === 'SELL' || d === 'BEARISH' ? 'Baissier' : d === 'MIXED' ? 'Mixte' : 'Neutre / absent';
  const unit = x => ({
    '1m': 'M1',
    '5m': 'M5',
    '15m': 'M15',
    '30m': 'M30',
    '1h': 'H1',
    '2h': 'H2',
    '4h': 'H4',
    '8h': 'H8',
    '1d': 'D1'
  })[x] || String(x || '').toUpperCase();
  const macro = data?.fundamentalContext;
  const candidateName = id => data?.selection?.candidates?.find(x => x.id === id)?.titre || (data?.strategieAppliquee?.id === id ? data.strategieAppliquee.titre : null) || id;
  return /*#__PURE__*/React.createElement("section", {
    className: "panel",
    style: {
      padding: 14,
      display: 'grid',
      gap: 10
    },
    "aria-label": "Alignement par strat\xE9gie"
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: 0,
      fontSize: 15
    }
  }, "Alignement multi-timeframe par strat\xE9gie"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--dim)'
    }
  }, symbol, " \xB7 ", provider, " \xB7 graphique ", unit(tf), ". Les r\xF4les viennent de la fiche et du moteur, pas d'un vote global entre unit\xE9s. Les trac\xE9s locaux ne valent pas confirmation d'entr\xE9e."), !data ? /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Verdict du moteur indisponible pour ce march\xE9.") : !rows.length ? /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Aucun parcours de strat\xE9gie \xE9valu\xE9. V\xE9rifier les fiches admissibles et leur unit\xE9 d'ex\xE9cution.") : null, data?.profilesRefuses?.length > 0 && /*#__PURE__*/React.createElement("details", null, /*#__PURE__*/React.createElement("summary", null, "Fiches non admissibles (", data.profilesRefuses.length, ")"), data.profilesRefuses.map((p, i) => /*#__PURE__*/React.createElement("p", {
    key: p.id || i,
    style: {
      fontSize: 12,
      overflowWrap: 'anywhere'
    }
  }, candidateName(p.id), " : ", p.motif))), rows.map(([key, v]) => /*#__PURE__*/React.createElement("details", {
    key: key,
    open: rows.length === 1,
    style: {
      border: '1px solid var(--border)',
      borderRadius: 10,
      padding: 10
    }
  }, /*#__PURE__*/React.createElement("summary", {
    style: {
      cursor: 'pointer',
      overflowWrap: 'anywhere'
    }
  }, /*#__PURE__*/React.createElement("b", null, candidateName(key.replace(/^strat:/, ''))), " \xB7 ", /*#__PURE__*/React.createElement("span", {
    style: {
      color: v.aligne === true ? 'var(--green)' : 'var(--muted)'
    }
  }, v.aligne === true ? 'Alignement technique confirmé' : v.conflit ? 'Conflit d’unités' : 'Alignement non confirmé')), v.motif && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, v.motif), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,140px),1fr))',
      gap: 8,
      marginTop: 8
    }
  }, (v.detail || []).map((d, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      border: '1px solid var(--border)',
      borderRadius: 8,
      padding: 9,
      minWidth: 0
    }
  }, /*#__PURE__*/React.createElement("small", {
    style: {
      color: 'var(--dim)'
    }
  }, roles[d.role] || d.role || 'Unité'), /*#__PURE__*/React.createElement("b", {
    style: {
      display: 'block',
      fontSize: 17,
      margin: '4px 0'
    }
  }, unit(d.tf)), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12
    }
  }, direction(d.direction), " \xB7 ", d.contexteNeutre ? 'Contexte neutre autorisé' : d.support === true ? 'Preuve concordante' : d.status === 'confirme' ? 'Confirmation observée' : 'Non confirmé'), (d.raison || d.erreur) && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      overflowWrap: 'anywhere'
    }
  }, d.raison || d.erreur), Number.isFinite(d.candleCloseAt) && /*#__PURE__*/React.createElement("small", {
    style: {
      color: 'var(--dim)'
    }
  }, "Cl\xF4ture ", new Date(d.candleCloseAt).toLocaleString('fr-FR'))))), macro?.pair && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12,
      color: 'var(--dim)'
    }
  }, "Lecture fondamentale par rapport au parcours : ", macro.macroBlocked ? 'Restriction calendrier' : !['BUY', 'SELL'].includes(v.direction) || !['BULLISH', 'BEARISH'].includes(macro.bias) ? 'Concordance non établie' : v.direction === 'BUY' === (macro.bias === 'BULLISH') ? 'Biais indicatif concordant' : 'Biais indicatif opposé', ". Le contexte macro n'autorise pas une entr\xE9e."), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, "Alignement technique distinct du calendrier, des frais, du risque et de la qualification. Aucun ordre autoris\xE9 par cet affichage."))), /*#__PURE__*/React.createElement("div", {
    style: {
      border: '1px solid var(--border)',
      borderRadius: 10,
      padding: 12
    }
  }, /*#__PURE__*/React.createElement("b", null, "Contexte fondamental & calendrier"), !macro ? /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Contexte fondamental non disponible. Ne pas interpr\xE9ter comme favorable.") : !macro.pair ? /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Biais macro par paire non applicable \xE0 cet instrument. Les indices synth\xE9tiques ne re\xE7oivent pas un biais Forex invent\xE9.") : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "Biais : ", direction(macro.bias), " \xB7 ", macro.newsCount ?? '—', " article(s) associ\xE9(s) \xB7 ", macro.fredAvailable ? 'Indicateurs macro disponibles' : 'Indicateurs macro indisponibles'), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, macro.macroBlocked ? 'Restriction calendrier signalée' : macro.macroReason || 'Aucune restriction documentée dans ce contexte indicatif'), macro.nextEvent && /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 12
    }
  }, "\xC9v\xE9nement : ", macro.nextEvent.title, " \xB7 ", macro.nextEvent.kinshasaTime || 'Horaire non documenté'), (macro.reasons || []).map((reason, i) => /*#__PURE__*/React.createElement("p", {
    key: i,
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, reason))), /*#__PURE__*/React.createElement("small", {
    style: {
      color: 'var(--dim)'
    }
  }, "Contexte indicatif : ne remplace jamais les contr\xF4les du moteur.")));
}
function WorkspaceTabs({
  items,
  value,
  onChange,
  label
}) {
  return /*#__PURE__*/React.createElement("nav", {
    className: "workspace-tabs",
    "aria-label": label
  }, items.map(([id, text, icon]) => /*#__PURE__*/React.createElement("button", {
    key: id,
    type: "button",
    className: value === id ? 'is-active' : '',
    "aria-pressed": value === id,
    onClick: () => onChange(id)
  }, icon && /*#__PURE__*/React.createElement("i", {
    className: 'fas ' + icon,
    "aria-hidden": "true"
  }), text)));
}
const workspaceRoot = id => ({
  news: 'macro',
  cot: 'macro',
  history: 'analyze',
  termes: 'patterns',
  add: 'strategies',
  outils: 'systeme'
})[id] || id;
const workspaceGroups = {
  macro: [['macro', 'Contexte macro', 'fa-earth-africa'], ['cot', 'Positionnement COT', 'fa-chart-column'], ['news', 'Actualités', 'fa-newspaper']],
  analyze: [['analyze', 'Nouvelle analyse', 'fa-crosshairs'], ['history', 'Historique', 'fa-clock-rotate-left']],
  patterns: [['patterns', 'Motifs', 'fa-shapes'], ['termes', 'Glossaire', 'fa-book-open']],
  strategies: [['strategies', 'Bibliothèque', 'fa-book'], ['add', 'Ajouter une stratégie', 'fa-plus']],
  systeme: [['systeme', 'Services & santé', 'fa-shield-halved'], ['outils', 'Outils', 'fa-toolbox']]
};
function LiveMarket({
  onToJournal,
  target = null,
  onTargetConsumed = null
}) {
  const [workspaceView, setWorkspaceView] = useState('chart');
  const [decisionSnapshot, setDecisionSnapshot] = useState(null);
  const [aiAnnotations, setAiAnnotations] = useState(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [meta, setMeta] = useState({
    symbols: [],
    timeframes: ['1m', '5m', '15m', '1h']
  });
  const [symbol, setSymbol] = useState('frxXAUUSD');
  const [provider, setProvider] = useState('deriv');
  const [tf, setTf] = useState('5m');
  useEffect(() => {
    if (!target || !target.symbol) return;
    setSymbol(target.symbol);
    if (target.provider) setProvider(target.provider);
    if (target.tf) setTf(target.tf);
    if (typeof onTargetConsumed === 'function') onTargetConsumed();
  }, [target]);
  const [weeklyView, setWeeklyView] = useState(false);
  const [chartLayout, setChartLayout] = useState('1');
  const splitHtf = chartLayout !== '1';
  const [showChartTools, setShowChartTools] = useState(false);
  const [htf, setHtf] = useState('4h');
  const [htf2, setHtf2] = useState('1h');
  const [htfData, setHtfData] = useState({
    candles: [],
    report: null,
    scope: ''
  });
  const [htf2Data, setHtf2Data] = useState({
    candles: [],
    report: null,
    scope: ''
  });
  useEffect(() => {
    if (provider !== 'binance') setWeeklyView(false);
  }, [provider]);
  const [intelRefreshKey, setIntelRefreshKey] = useState(0);
  useEffect(() => {
    if (!splitHtf || weeklyView || vue !== 'app') return;
    let active = true;
    const targetScope = `${symbol}|${provider}|${htf}`;
    Promise.all([api(`/market/candles?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(htf)}&count=200&provider=${encodeURIComponent(provider)}`).then(r => r.ok ? r.json().catch(() => null) : null), api(`/market/structure?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(htf)}&count=200&provider=${encodeURIComponent(provider)}`).then(r => r.ok ? r.json().catch(() => null) : null)]).then(([cRes, sRes]) => {
      if (!active) return;
      setHtfData({
        candles: Array.isArray(cRes?.candles) ? cRes.candles : [],
        report: sRes?.report || sRes || null,
        scope: targetScope
      });
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [splitHtf, weeklyView, symbol, provider, htf, intelRefreshKey]);
  useEffect(() => {
    if (chartLayout !== '3' || weeklyView || vue !== 'app') return;
    let active = true;
    const targetScope = `${symbol}|${provider}|${htf2}`;
    Promise.all([api(`/market/candles?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(htf2)}&count=200&provider=${encodeURIComponent(provider)}`).then(r => r.ok ? r.json().catch(() => null) : null), api(`/market/structure?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(htf2)}&count=200&provider=${encodeURIComponent(provider)}`).then(r => r.ok ? r.json().catch(() => null) : null)]).then(([cRes, sRes]) => {
      if (!active) return;
      setHtf2Data({
        candles: Array.isArray(cRes?.candles) ? cRes.candles : [],
        report: sRes?.report || sRes || null,
        scope: targetScope
      });
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [chartLayout, weeklyView, symbol, provider, htf2, intelRefreshKey]);
  const [liveWatches, setLiveWatches] = useState([]);
  const [liveEvents, setLiveEvents] = useState([]);
  const [mtfProfile, setMtfProfile] = useState('INTRADAY');
  const [marketIntelResponse, setMarketIntel] = useState(null);
  const intelScope = JSON.stringify([symbol, provider, mtfProfile]);
  const marketIntel = marketIntelResponse?.scope === intelScope ? marketIntelResponse.data : null;
  useEffect(() => {
    if (weeklyView) return;
    let active = true;
    api(`/market/intelligence?symbol=${encodeURIComponent(symbol)}&provider=${encodeURIComponent(provider)}&profile=${encodeURIComponent(mtfProfile)}`).then(r => r.ok ? r.json().catch(() => null) : null).then(d => {
      if (active && d?.success) setMarketIntel({
        scope: intelScope,
        data: d.intelligence || null
      });
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [symbol, provider, mtfProfile, intelRefreshKey, weeklyView]);
  useEffect(() => {
    if (weeklyView) {
      setAiAnnotations(null);
      setLiveWatches([]);
      setLiveEvents([]);
      return;
    }
    let active = true;
    setAiAnnotations(null);
    api(`/chart/annotations?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}&provider=${encodeURIComponent(provider)}`).then(r => r.json().catch(() => null)).then(d => {
      if (active && d?.success) setAiAnnotations(d.annotations || null);
    }).catch(() => {});
    api('/setups/watches?active=1').then(r => r.ok ? r.json().catch(() => null) : null).then(d => {
      if (active && d?.success && Array.isArray(d.watches)) {
        setLiveWatches(d.watches.filter(w => w.symbol === symbol && w.provider === provider));
      }
    }).catch(() => {});
    const ls = window.FiveTradeLiveStream;
    const unsub = ls && typeof ls.subscribe === 'function' ? ls.subscribe(ev => {
      const p = ev?.payload?.payload || ev?.payload;
      if (ev?.type === 'chart.annotated' && p?.symbol === symbol && p?.tf === tf && p?.provider === provider) {
        setAiAnnotations(p.annotations || null);
        setLiveEvents(prev => [{
          at: Date.now(),
          type: 'CHART',
          label: `Tracés IA actualisés (${tf})`,
          tone: 'info'
        }, ...prev].slice(0, 8));
      } else if (ev?.type && ev.type.startsWith('setup.') && (!p?.symbol || p.symbol === symbol)) {
        const st = p?.state || ev.type;
        const tone = st === 'INVALIDATED' ? 'bad' : st === 'ZONE_REACHED' || st === 'AWAITING_CONFIRMATION' ? 'ok' : 'warn';
        const label = p?.surveillanceAlert?.title || `${st} · ${p?.tf || tf} ${p?.direction || ''} @ ${p?.price ?? '—'}`;
        setLiveEvents(prev => [{
          at: p?.tickAt || Date.now(),
          type: st,
          label,
          tone
        }, ...prev].slice(0, 8));
        api('/setups/watches?active=1').then(r => r.ok ? r.json().catch(() => null) : null).then(d => {
          if (active && d?.success && Array.isArray(d.watches)) setLiveWatches(d.watches.filter(w => w.symbol === symbol && w.provider === provider));
        }).catch(() => {});
      } else if (ev?.type === 'signal.published' && (!p?.symbol || p.symbol === symbol)) {
        setLiveEvents(prev => [{
          at: Date.now(),
          type: 'SIGNAL',
          label: `Signal publié · ${p?.direction || ''} ${p?.tf || tf}`,
          tone: 'ok'
        }, ...prev].slice(0, 8));
      } else if (ev?.type === 'scanner.cycle') {
        setIntelRefreshKey(n => n + 1);
      }
    }) : null;
    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, [symbol, tf, provider, weeklyView]);
  const [profondeur, setProfondeur] = useState(300);
  const [syncTime, setSyncTime] = useState(null);
  const lastHistoryBumpRef = useRef(0);
  const handleNeedMoreHistory = useCallback(() => {
    const nowMs = Date.now();
    if (nowMs - lastHistoryBumpRef.current < 2500) return;
    lastHistoryBumpRef.current = nowMs;
    setProfondeur(p => p < 1000 ? Math.min(1000, p + 300) : p);
  }, []);
  const [mode, setMode] = useState('auto');
  const [strategiesChoisies, setStrategiesChoisies] = useState([]);
  const [choixOuvert, setChoixOuvert] = useState(false);
  const [filtreProfil, setFiltreProfil] = useState('');
  const [profils, setProfils] = useState([]);
  const [reglages, setReglages] = useState(false); // panneau de réglages replié

  const [candles, setCandles] = useState([]);
  const [observedChartScope, setObservedChartScope] = useState(null);
  const [report, setReport] = useState(null);
  const [vocabulaire, setVocabulaire] = useState(null);
  const [playbooks, setPlaybooks] = useState(null);
  const [decision, setDecision] = useState(null); // DecisionEngine complet
  const [verdict, setVerdict] = useState(null); // verdict détaillé (règles, force)
  const [sse, setSse] = useState(null); // flux temps réel (repli)
  const [confluence, setConfluence] = useState(null);
  const [statuts, setStatuts] = useState([]);
  const [journal, setJournal] = useState([]);
  const [tick, setTick] = useState(null);
  const [tickRate, setTickRate] = useState(0);
  const tickPrec = useRef(null);
  const [live, setLive] = useState(false);
  const [ticks, setTicks] = useState(0);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const [big, setBig] = useState(false);
  const [vue, setVue] = useState('app');
  const [filtre, setFiltre] = useState('all');
  const [typeTrade, setTypeTrade] = useState('auto');
  const [etroi, setEtroit] = useState(() => typeof window !== 'undefined' && window.innerWidth < 820);
  const [actifs, setActifs] = useState([]);
  const [catalogueOuvert, setCatalogueOuvert] = useState(false);
  const [filtreCatalogue, setFiltreCatalogue] = useState('');
  const [derivModalOuvert, setDerivModalOuvert] = useState(false);
  const [derivStatut, setDerivStatut] = useState(null);
  useEffect(() => {
    api('/deriv/status').then(r => r.json()).then(d => {
      if (d.success) setDerivStatut(d);
    }).catch(() => {});
  }, []);
  const dernierSignalSonoreRef = useRef(null);
  useEffect(() => {
    if (decision && decision.decision && decision.decision !== 'HOLD' && decision.decision !== 'NEUTRE') {
      const cle = `${symbol}-${decision.decision}-${decision.levels && decision.levels.entry || ''}`;
      if (dernierSignalSonoreRef.current !== cle) {
        dernierSignalSonoreRef.current = cle;
        SoundEngine.playSignal();
      }
    }
  }, [decision, symbol]);

  // L’unité du graphique ne change pas la surveillance.
  const changerTf = unit => {
    if (unit === '1w') {
      if (window.weeklyDataAvailable?.(provider, symbol)) setWeeklyView(true);
      return;
    }
    setWeeklyView(false);
    setTf(unit);
  };

  // Calques visuels SMC interactifs sur le graphique
  const [calqueAutoDraw, setCalqueAutoDraw] = useState(true);
  const [geometry, setGeometry] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('5trade.chart.geometry.v1') || '{}');
      return Object.fromEntries(CHART_GEOMETRY_LAYERS.map(([key]) => [key, typeof saved?.[key] === 'boolean' ? saved[key] : DEFAULT_GEOMETRY_LAYERS[key]]));
    } catch {
      return DEFAULT_GEOMETRY_LAYERS;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('5trade.chart.geometry.v1', JSON.stringify(geometry));
    } catch {}
  }, [geometry]);
  const [crtReference, setCrtReference] = useState('');
  const [crtSource, setCrtSource] = useState(null);
  const [calqueStructure, setCalqueStructure] = useState(true);
  const [calqueSweeps, setCalqueSweeps] = useState(true);
  const [calqueZones, setCalqueZones] = useState(true);
  const [calqueNiveaux, setCalqueNiveaux] = useState(true);
  const [calqueOrderFlow, setCalqueOrderFlow] = useState(true);
  const [calqueTpo, setCalqueTpo] = useState(false);
  const [tpoPacket, setTpoPacket] = useState(null);
  const [calqueEma, setCalqueEma] = useState(false);
  useEffect(() => {
    const maj = () => setEtroit(window.innerWidth < 820);
    window.addEventListener('resize', maj);
    return () => window.removeEventListener('resize', maj);
  }, []);

  // Chargement des instruments actifs persistants depuis le serveur (source de vérité unique)
  useEffect(() => {
    (async () => {
      try {
        const res = await (await api('/instruments/actifs')).json();
        if (res.success && Array.isArray(res.instruments)) {
          setActifs(res.instruments);
          if (res.instruments.length > 0 && !res.instruments.some(a => a.symbol === symbol)) {
            setSymbol(res.instruments[0].symbol);
            setProvider(res.instruments[0].provider);
            if (res.instruments[0].tf) setTf(res.instruments[0].tf);
          }
        }
      } catch (e) {/* hors-ligne : garde la sélection par défaut */}
    })();
  }, []);
  const toggleInstrument = async (sym, actif, details = {}) => {
    try {
      const res = await (await api('/instruments/actifs/toggle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          symbol: sym,
          actif: !!actif,
          provider: details.provider || (sym.startsWith('frx') || sym.startsWith('R_') ? 'deriv' : 'binance'),
          label: details.label || sym,
          tv: details.tv || sym,
          tf: details.tf || '5m'
        })
      })).json();
      if (res.success && Array.isArray(res.instruments)) {
        setActifs(res.instruments);
        if (actif) {
          setSymbol(sym);
          if (details.provider) setProvider(details.provider);
          if (details.tf) setTf(details.tf);
        } else if (sym === symbol) {
          if (res.instruments.length > 0) {
            setSymbol(res.instruments[0].symbol);
            setProvider(res.instruments[0].provider);
            setTf(res.instruments[0].tf || '5m');
          }
        }
      }
    } catch (e) {
      console.error('Erreur toggle instrument :', e);
    }
  };

  // Profils (stratégies de la base) pour le mode « Ma stratégie ».
  useEffect(() => {
    (async () => {
      try {
        const d = await (await api('/strategies/profiles')).json();
        if (d.success) setProfils(d.profils || []);
      } catch (e) {/* la sélection reste vide, le direct fonctionne en auto */}
    })();
  }, []);

  // Marchés disponibles.
  useEffect(() => {
    (async () => {
      try {
        const m = await (await api('/market/symbols')).json();
        if (m.success) setMeta({
          symbols: m.symbols || [],
          timeframes: m.timeframes || meta.timeframes
        });
      } catch (e) {/* hors ligne : on garde les valeurs par défaut */}
    })();
  }, []);
  const paramsCommuns = useCallback(() => {
    const p = `symbol=${encodeURIComponent(symbol)}&tf=${tf}&provider=${provider}&mode=${mode}`;
    return mode === 'manuel' && strategiesChoisies.length ? p + '&strategies=' + encodeURIComponent(strategiesChoisies.join(',')) : p;
  }, [symbol, tf, provider, mode, strategiesChoisies.join(',')]);

  // Changement de marché : on vide tout de suite (jamais l'ancien marché étiqueté).
  useEffect(() => {
    setCandles([]);
    setReport(null);
    setVocabulaire(null);
    setDecision(null);
    setSse(null);
    setConfluence(null);
    setTicks(0);
    window.__debutAnalyse = Date.now(); // point de départ du compteur d'attente
  }, [symbol, tf, provider]);

  // Bougies + structure (playbooks, vocabulaire) — rafraîchi régulièrement.
  const marketRequest = useRef(null);
  const chartScope = JSON.stringify([symbol, tf, provider]);
  const liveNarrative = useMemo(() => {
    if (weeklyView || observedChartScope !== chartScope) return [];
    const htfAuto = splitHtf && htfData.candles?.length ? window.FiveTradeAutoDraw?.analyze(htfData.candles, htf, {
      symbol,
      provider
    }) : null;
    return window.FiveTradeAutoDraw?.narrateLiveStructure?.({
      symbol,
      tf,
      candles,
      report,
      marketIntel,
      playbooks,
      htfTrend: htfAuto?.trend ? `${htf.toUpperCase()} ${htfAuto.trend}` : null
    }) || [];
  }, [weeklyView, observedChartScope, chartScope, symbol, tf, provider, candles, report, marketIntel, playbooks, splitHtf, htfData.candles, htf]);
  const mergedLiveEvents = useMemo(() => {
    const seen = new Set();
    return [...liveEvents, ...liveNarrative].filter(ev => {
      const key = `${ev.type}|${ev.label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 8);
  }, [liveEvents, liveNarrative]);
  const chartTpo = useMemo(() => {
    if (!calqueTpo || observedChartScope !== chartScope || offline) return null;
    return window.FiveTradeChartSeries?.chartTpo(tpoPacket, candles, {
      symbol,
      provider,
      timeframe: tf
    }) ?? null;
  }, [calqueTpo, observedChartScope, chartScope, offline, tpoPacket, candles, symbol, provider, tf]);
  const marketKey = JSON.stringify([symbol, tf, provider, profondeur]);
  const referenceOptions = {
    '1d': [],
    '8h': ['1d'],
    '2h': ['1d', '4h'],
    '1h': ['1d'],
    '15m': ['4h'],
    '5m': ['4h', '1h'],
    '1m': ['15m']
  }[tf] || [];
  const referenceTf = referenceOptions.includes(crtReference) ? crtReference : '';
  const crtKey = JSON.stringify([chartScope, referenceTf]);
  useEffect(() => {
    if (weeklyView || !geometry.crt || !calqueAutoDraw || !referenceTf) return;
    const controller = new AbortController();
    let active = true;
    const pull = async () => {
      try {
        const r = await api(`/market/candles?symbol=${encodeURIComponent(symbol)}&tf=${referenceTf}&count=60&provider=${provider}`, {
          signal: controller.signal
        });
        const data = r.ok ? await r.json() : null;
        if (!active) return;
        const same = data?.success === true && !data.offline && data.symbol === symbol && data.provider === provider && data.timeframe === referenceTf;
        setCrtSource({
          key: crtKey,
          bars: same && Array.isArray(data.candles) ? data.candles : []
        });
      } catch {
        if (active) setCrtSource({
          key: crtKey,
          bars: []
        });
      }
    };
    pull();
    const interval = setInterval(pull, 60_000);
    return () => {
      active = false;
      controller.abort();
      clearInterval(interval);
    };
  }, [crtKey, geometry.crt, calqueAutoDraw, weeklyView]);
  const crtProjection = useMemo(() => {
    if (!referenceTf) return null;
    if (crtSource?.key !== crtKey || !crtSource.bars.length || offline || observedChartScope !== chartScope) return {
      levels: [],
      reason: 'Flux de référence non confirmé'
    };
    const duration = window.FiveTradeAutoDraw?.steps[tf] || 0;
    const last = candles.findLast(x => x.closed === true);
    if (!last) return {
      levels: [],
      reason: 'Aucune clôture de déclenchement'
    };
    const result = window.FiveTradeChartCRT.analyze({
      referenceBars: crtSource.bars,
      triggerBars: candles,
      referenceTf,
      triggerTf: tf,
      instrument: symbol,
      provider,
      nowMs: last.t + duration
    });
    const status = {
      UNAVAILABLE: 'Référence ou bougies de déclenchement indisponibles',
      AWAITING_SWEEP: 'Range clôturé, attente d’un balayage',
      AWAITING_CONFIRMATION: 'Balayage réintégré, attente d’une clôture structurelle',
      CONFIRMED: 'Configuration CRT observée, aucun signal publié',
      COMPLETED: 'Borne opposée atteinte',
      INVALIDATED: 'Configuration invalidée',
      EXPIRED: 'Fenêtre de lecture expirée'
    };
    return {
      ...result,
      reason: status[result.status]
    };
  }, [referenceTf, crtSource, crtKey, offline, observedChartScope, chartScope, candles, tf]);
  const marketKeyRef = useRef(marketKey);
  marketKeyRef.current = marketKey;
  const load = useCallback(async () => {
    if (weeklyView) return;
    if (marketRequest.current?.key === marketKey) return;
    marketRequest.current?.controller.abort();
    const controller = new AbortController();
    const request = {
      key: marketKey,
      controller
    };
    marketRequest.current = request;
    const valid = () => marketRequest.current === request && marketKeyRef.current === marketKey && !controller.signal.aborted;
    setErr('');
    try {
      const [cb, st] = await Promise.all([api(`/market/candles?symbol=${encodeURIComponent(symbol)}&tf=${tf}&count=${profondeur}&provider=${provider}&tpo=1`, {
        signal: controller.signal
      }).then(r => r.ok ? r.json() : null).catch(() => null), api(`/market/structure?symbol=${encodeURIComponent(symbol)}&tf=${tf}&provider=${provider}`, {
        signal: controller.signal
      }).then(r => r.ok ? r.json() : null).catch(() => null)]);
      if (!valid()) return;
      const same = x => x?.success === true && x.symbol === symbol && x.timeframe === tf && x.provider === provider;
      if (same(cb) && Array.isArray(cb.candles)) {
        setCandles(cb.candles);
        setTpoPacket(cb.tpo ?? null);
        setObservedChartScope(chartScope);
        setOffline(!!cb.offline);
      } else {
        if (cb?.success === true) {
          setCandles([]);
          setObservedChartScope(null);
        }
        setOffline(true);
        setTpoPacket(null);
        setErr(cb && cb.error || 'chargement des bougies de ce fournisseur impossible');
      }
      if (same(st) && st.report) {
        setReport(st.report);
        setVocabulaire(st.vocabulaire || null);
        setPlaybooks(st.playbooks || null);
      } else {
        setReport(null);
        setVocabulaire(null);
        setPlaybooks(null);
      }
    } catch (e) {
      if (valid()) setErr(String(e.message || e));
    } finally {
      if (marketRequest.current === request) marketRequest.current = null;
    }
  }, [symbol, tf, provider, profondeur, marketKey, chartScope, weeklyView]);
  useEffect(() => {
    if (weeklyView) return;
    let vivant = true;
    const recharger = () => {
      if (vivant) load();
    };
    setCandles([]);
    setTpoPacket(null);
    setReport(null);
    setVocabulaire(null);
    setPlaybooks(null);
    setLastUpdate(null);
    setOffline(true);
    setResult(null);
    recharger();
    const it = setInterval(recharger, 5000);
    return () => {
      vivant = false;
      clearInterval(it);
      marketRequest.current?.controller.abort();
      marketRequest.current = null;
    };
  }, [load, weeklyView]);

  // Raccourcis clavier pro en direct (UT 1-5, Catalogue C, Deriv D, Rafraîchir R)
  useEffect(() => {
    const onKeyDown = e => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === '1') changerTf('1m');else if (k === '2') changerTf('5m');else if (k === '3') changerTf('15m');else if (k === '4') changerTf('1h');else if (k === '5') changerTf('4h');else if (k === 'c') setCatalogueOuvert(o => !o);else if (k === 'd') setDerivModalOuvert(o => !o);else if (k === 'r') load();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [load, symbol, provider]);

  // Décision complète du moteur (arbitrage 5 niveaux) — et alignement MTF.
  useEffect(() => {
    if (weeklyView) {
      setDecision(null);
      setDecisionSnapshot(null);
      setConfluence(null);
      setVerdict(null);
      return;
    }
    let vivant = true;
    const inflight = new Set();
    const controller = new AbortController();
    const once = (key, fn) => async () => {
      if (inflight.has(key) || !vivant) return;
      inflight.add(key);
      try {
        await fn();
      } finally {
        inflight.delete(key);
      }
    };
    const chargerDecision = once('decision', async () => {
      try {
        const d = await (await api(`/decision?${paramsCommuns()}`, {
          signal: controller.signal
        })).json();
        if (vivant && d.success && d.decision && d.symbol === symbol && d.timeframe === tf && d.provider === provider) {
          setDecision(d.decision);
          setDecisionSnapshot({
            ...d,
            receivedAt: Date.now(),
            requestKey: paramsCommuns()
          });
        }
      } catch (e) {/* repli : le flux SSE garde le dernier verdict */}
    });
    const chargerVerdict = once('verdict', async () => {
      try {
        const d = await (await api(`/signals?${paramsCommuns()}`, {
          signal: controller.signal
        })).json();
        if (vivant && d.success && d.verdict) setVerdict(d.verdict);
      } catch (e) {/* verdict détaillé absent : on n'affiche rien plutôt qu'un faux */}
    });
    const chargerConfluence = once('confluence', async () => {
      try {
        const d = await (await api(`/signals/confluence?${paramsCommuns()}`, {
          signal: controller.signal
        })).json();
        if (vivant && d.success) setConfluence(d);
      } catch (e) {/* pas d'alignement : on n'affiche rien plutôt qu'un faux */}
    });
    const chargerStatuts = once('statuts', async () => {
      try {
        const d = await (await api('/live/statuts', {
          signal: controller.signal
        })).json();
        if (vivant && d.success) setStatuts(Array.isArray(d.statuts) ? d.statuts : []);
      } catch (e) {/* table absente : liste vide, jamais inventée */}
    });
    const chargerJournal = once('journal', async () => {
      try {
        const d = await (await api('/journal-signaux?limite=40', {
          signal: controller.signal
        })).json();
        if (vivant && d.success) setJournal(Array.isArray(d.signaux) ? d.signaux : []);
      } catch (e) {/* journal absent : section vide */}
    });
    setDecision(null);
    setDecisionSnapshot(null);
    setConfluence(null);
    setVerdict(null);
    chargerDecision();
    chargerVerdict();
    chargerConfluence();
    chargerStatuts();
    chargerJournal();
    const iDec = setInterval(() => {
      if (vivant) chargerDecision();
    }, 15000);
    const iVer = setInterval(() => {
      if (vivant) chargerVerdict();
    }, 15000);
    const iConf = setInterval(() => {
      if (vivant) chargerConfluence();
    }, 60000);
    const iStat = setInterval(() => {
      if (vivant) chargerStatuts();
    }, 30000);
    const iJour = setInterval(() => {
      if (vivant) chargerJournal();
    }, 60000);
    return () => {
      vivant = false;
      controller.abort();
      clearInterval(iDec);
      clearInterval(iVer);
      clearInterval(iConf);
      clearInterval(iStat);
      clearInterval(iJour);
    };
  }, [paramsCommuns, weeklyView]);

  // Le flux ne peut alimenter le graphique qu'après un hello du périmètre demandé.
  useEffect(() => {
    setLive(false);
    if (weeklyView) return;
    let alive = true,
      verified = false;
    const es = new EventSource(`/api/market/stream?symbol=${encodeURIComponent(symbol)}&tf=${tf}&provider=${provider}`);
    es.addEventListener('hello', event => {
      if (!alive) return;
      try {
        const d = JSON.parse(event.data);
        verified = d.symbol === symbol && d.tf === tf && d.provider === provider;
      } catch {
        verified = false;
      }
      setLive(verified);
    });
    es.addEventListener('candle', ev => {
      if (!alive || !verified) return;
      try {
        const c = JSON.parse(ev.data);
        if (!Number.isSafeInteger(c?.t) || c.provider && c.provider !== provider) return;
        setObservedChartScope(chartScope);
        setCandles(prev => {
          if (!prev.length) return [c];
          const last = prev[prev.length - 1];
          if (last.t === c.t) {
            if (c.closed === true && last.closed !== true) setIntelRefreshKey(n => n + 1);
            return [...prev.slice(0, -1), c];
          }
          if (c.t > last.t) {
            setIntelRefreshKey(n => n + 1);
            return [...prev, c].slice(-profondeur);
          }
          return prev;
        });
        setTicks(n => n + 1);
        setLastUpdate(Date.now());
      } catch (e) {/* trame illisible : ignorée */}
    });
    es.addEventListener('error', () => {
      verified = false;
      if (alive) setLive(false);
    });
    return () => {
      alive = false;
      es.close();
    };
  }, [symbol, tf, provider, profondeur, chartScope, weeklyView]);

  // Ticks bruts (prix réel).
  useEffect(() => {
    if (!symbol || weeklyView) return;
    setTick(null);
    setTickRate(0);
    tickPrec.current = null;
    const es = new EventSource(`/api/market/ticks?symbol=${encodeURIComponent(symbol)}&provider=${provider}`);
    let recus = 0;
    es.addEventListener('tick', ev => {
      try {
        const t = JSON.parse(ev.data);
        if (t.symbole !== symbol || t.source !== provider || !Number.isFinite(t.t) || !Number.isFinite(t.prix) || t.prix <= 0) return;
        setTick({
          ...t,
          prec: tickPrec.current,
          symbol: t.symbole,
          provider: t.source,
          receivedAt: Date.now()
        });
        tickPrec.current = t.prix;
        recus++;
      } catch (e) {/* tick illisible */}
    });
    es.addEventListener('error', () => {});
    const compteur = setInterval(() => {
      setTickRate(recus);
      recus = 0;
    }, 1000);
    return () => {
      clearInterval(compteur);
      es.close();
    };
  }, [symbol, provider, weeklyView]);

  // Verdict en direct (SSE) : repli immédiat du Decision Center.
  useEffect(() => {
    setSse(null);
    if (weeklyView) return;
    const es = new EventSource(`/api/signals/stream?${paramsCommuns()}`);
    es.addEventListener('signal', ev => {
      try {
        setSse(JSON.parse(ev.data));
      } catch (e) {/* trame illisible */}
    });
    return () => es.close();
  }, [paramsCommuns, weeklyView]);
  const analyser = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await (await api('/market/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          symbol,
          tf,
          provider,
          maxStrategies: 3
        })
      })).json();
      if (!r.success) throw new Error(r.error || 'analyse impossible');
      setResult(r);
    } catch (e) {
      setErr(String(e.message || e));
    } finally {
      setBusy(false);
    }
  };
  const last = candles.length ? candles[candles.length - 1] : null;
  const prix = tick ? tick.prix : last ? last.c : null;
  const cur = meta.symbols.find(s => s.symbol === symbol && s.provider === provider);
  const providerLabel = cur ? cur.tv || cur.providerLabel : provider;
  const sensAffiche = decision && decision.signal && decision.signal.sens || sse && sse.direction || null;
  // Verdict du flux : porte le mode et la stratégie réellement appliquée
  // (mode manuel). Sert aussi à nommer la stratégie à l'écran.
  const signal = sse;
  // Setup chiffré : le meilleur signal de l'arbitrage. S'il vient d'un motif,
  // ses niveaux vivent dans entree/stop/objectifs — on les remonte pour ne pas
  // perdre un setup pourtant validé par le moteur.
  const meilleurSetup = (() => {
    if (!decision || !decision.signal) return null;
    const s = decision.signal;
    if (s.levels) return s;
    const plein = (decision.signaux || []).find(x => x.id === s.id);
    return plein ? {
      ...s,
      levels: {
        entry: plein.entree,
        stop: plein.stop,
        target1: (plein.objectifs || [])[0],
        target2: (plein.objectifs || [])[1],
        target3: (plein.objectifs || [])[2]
      }
    } : s;
  })();

  // W1 observation is isolated from the operational execution timeframe.
  if (weeklyView && window.weeklyDataAvailable?.(provider, symbol)) return /*#__PURE__*/React.createElement("div", {
    className: "workspace-page"
  }, /*#__PURE__*/React.createElement("section", {
    className: "panel",
    style: {
      padding: 12,
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: 8,
      alignItems: 'center'
    }
  }, /*#__PURE__*/React.createElement("b", null, symbol, " \xB7 ", provider === 'deriv' ? 'Deriv D1 agrégé' : 'Binance natif', " \xB7 W1 observation"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": provider === 'deriv' ? 'Instrument W1 Deriv' : 'Instrument W1 Binance',
    value: symbol,
    onChange: ev => setSymbol(ev.target.value)
  }, (meta.symbols || []).filter(s => s.provider === provider && window.weeklyDataAvailable?.(provider, s.symbol)).map(s => /*#__PURE__*/React.createElement("option", {
    key: s.symbol,
    value: s.symbol
  }, s.label, " (", s.symbol, ")"))), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    onClick: () => setWeeklyView(false)
  }, "Retour au moteur de d\xE9cision")), /*#__PURE__*/React.createElement(MultiTimeframeBar, {
    currentTf: "1w",
    provider: provider,
    symbol: symbol,
    onSelectTf: changerTf,
    confluence: null
  })), typeof window.WeeklyNativePanel === 'function' ? /*#__PURE__*/React.createElement(window.WeeklyNativePanel, {
    key: symbol + '|' + provider,
    api: api,
    symbol: symbol,
    provider: provider,
    renderChart: rows => /*#__PURE__*/React.createElement(PriceChart, {
      candles: rows,
      levels: [],
      signal: null,
      report: null,
      symbol: symbol,
      tf: "1w",
      provider: provider,
      showVolume: provider === 'binance',
      height: etroi ? 300 : 430,
      calques: {
        autoDraw: false,
        structure: false,
        sweeps: false,
        zones: false,
        niveaux: false,
        orderflow: false,
        tpo: false,
        ema: false
      }
    })
  }) : /*#__PURE__*/React.createElement("p", {
    role: "alert"
  }, "Module d\u2019observation W1 indisponible."));
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("details", {
    className: "workspace-market-list"
  }, /*#__PURE__*/React.createElement("summary", null, "March\xE9s surveill\xE9s \xB7 ", actifs.length), /*#__PURE__*/React.createElement(MarketScreenerBar, {
    actifs: actifs,
    currentSymbol: symbol,
    onSelect: (sym, prov, timeframe) => {
      setSymbol(sym);
      if (prov) setProvider(prov);
      if (timeframe) setTf(timeframe);
    }
  }), /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '8px 12px',
      marginBottom: 12,
      background: 'var(--panel)',
      border: '1px solid var(--border)',
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      marginRight: 6
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-layer-group",
    style: {
      color: '#38bdf8',
      fontSize: 13
    }
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      fontWeight: 800,
      textTransform: 'uppercase',
      letterSpacing: '.06em',
      color: 'var(--muted)'
    }
  }, "Instruments actifs (", actifs.length, ") :")), actifs.map(act => {
    const estSelectionne = act.symbol === symbol && act.provider === provider && (!act.tf || act.tf === tf);
    return /*#__PURE__*/React.createElement("div", {
      key: JSON.stringify([act.provider, act.symbol, act.tf]),
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '4px 9px',
        borderRadius: 6,
        background: estSelectionne ? 'rgba(56,189,248,0.18)' : 'rgba(148,163,184,0.08)',
        border: `1px solid ${estSelectionne ? '#38bdf8' : 'rgba(148,163,184,0.2)'}`,
        cursor: 'pointer'
      },
      onClick: () => {
        setSymbol(act.symbol);
        setProvider(act.provider);
        if (act.tf) setTf(act.tf);
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 11.5,
        fontWeight: estSelectionne ? 800 : 600,
        color: estSelectionne ? '#38bdf8' : '#e2e8f0'
      }
    }, act.label || act.symbol, " \xB7 ", act.tf || tf), /*#__PURE__*/React.createElement("button", {
      className: "btn ghost sm",
      style: {
        padding: '0 4px',
        fontSize: 9.5,
        color: 'var(--dim)',
        height: 18
      },
      title: `Retirer ${act.label || act.symbol} de l'écran live et du scan`,
      onClick: e => {
        e.stopPropagation();
        toggleInstrument(act.symbol, false);
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-xmark"
    })));
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    style: {
      padding: '4px 10px',
      fontSize: 11,
      background: 'rgba(56,189,248,0.15)',
      color: '#38bdf8',
      border: '1px solid rgba(56,189,248,0.4)'
    },
    onClick: () => setCatalogueOuvert(true),
    title: "Ajouter XAUUSD, des indices Deriv ou du Forex depuis le catalogue"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plus",
    style: {
      marginRight: 5
    }
  }), "Catalogue"), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    style: {
      padding: '4px 10px',
      fontSize: 11,
      background: derivStatut && derivStatut.connecte ? 'rgba(34,211,138,0.18)' : 'rgba(239,68,68,0.15)',
      color: derivStatut && derivStatut.connecte ? '#34d399' : '#f87171',
      border: `1px solid ${derivStatut && derivStatut.connecte ? 'rgba(34,211,138,0.4)' : 'rgba(239,68,68,0.4)'}`
    },
    onClick: () => setDerivModalOuvert(true),
    title: "Connecter mon Token et App ID Deriv pour ex\xE9cuter des ordres en direct"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plug",
    style: {
      marginRight: 5
    }
  }), derivStatut && derivStatut.connecte ? `Deriv : ${derivStatut.account ? derivStatut.account.loginid : 'Connecté'} ($${Number(derivStatut.account ? derivStatut.account.balance : 0).toFixed(0)})` : 'Broker Deriv (Token)'))), /*#__PURE__*/React.createElement(DerivModal, {
    ouvert: derivModalOuvert,
    onClose: () => setDerivModalOuvert(false),
    onRefresh: st => setDerivStatut(st)
  }), actifs.length === 0 && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 24,
      textAlign: 'center',
      marginBottom: 12,
      borderColor: 'rgba(245,158,11,0.4)',
      background: 'rgba(245,158,11,0.06)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-ban",
    style: {
      fontSize: 36,
      color: '#f59e0b',
      marginBottom: 10
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 17,
      fontWeight: 800,
      color: '#f59e0b'
    }
  }, "Aucun instrument actif s\xE9lectionn\xE9"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)',
      marginTop: 6,
      maxWidth: 520,
      margin: '6px auto 16px'
    }
  }, "Le scan automatique, les alertes Telegram et l'analyse de march\xE9 sont en pause.", /*#__PURE__*/React.createElement("br", null), "Activez ", /*#__PURE__*/React.createElement("b", null, "XAUUSD"), " ou des ", /*#__PURE__*/React.createElement("b", null, "indices synth\xE9tiques Deriv"), " depuis le catalogue pour d\xE9marrer la surveillance."), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    style: {
      background: '#38bdf8',
      color: '#0f172a',
      fontWeight: 800
    },
    onClick: () => setCatalogueOuvert(true)
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-book-open",
    style: {
      marginRight: 6
    }
  }), "Ouvrir le Catalogue d'Instruments")), catalogueOuvert && /*#__PURE__*/React.createElement("div", {
    style: {
      position: 'fixed',
      inset: 0,
      zIndex: 9999,
      background: 'rgba(0,0,0,0.8)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      width: '100%',
      maxWidth: 680,
      maxHeight: '85vh',
      display: 'flex',
      flexDirection: 'column',
      padding: 0,
      overflow: 'hidden',
      boxShadow: '0 20px 40px rgba(0,0,0,.9)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '14px 18px',
      borderBottom: '1px solid ' + TT.line,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      background: 'rgba(15,23,42,.8)'
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 15,
      color: '#fff'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-book-bookmark",
    style: {
      marginRight: 8,
      color: '#38bdf8'
    }
  }), "Catalogue des Instruments"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--muted)',
      marginTop: 2
    }
  }, "S\xE9lectionnez les march\xE9s actifs pour l'\xE9cran live, le scan automatique et les alertes Telegram")), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setCatalogueOuvert(false)
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-xmark"
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '10px 18px',
      borderBottom: '1px solid ' + TT.line
    }
  }, /*#__PURE__*/React.createElement("input", {
    className: "fld",
    placeholder: "Filtrer par symbole ou libell\xE9 (ex: XAUUSD, R_75, EUR)...",
    value: filtreCatalogue,
    onChange: e => setFiltreCatalogue(e.target.value),
    style: {
      width: '100%'
    }
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      overflowY: 'auto',
      padding: '14px 18px',
      flex: 1,
      display: 'grid',
      gap: 14
    }
  }, Object.entries((meta.symbols || []).reduce((acc, s) => {
    const k = s.kind === 'metal' || s.symbol && (s.symbol.includes('XAU') || s.symbol.includes('XAG')) ? 'Métaux précieux' : s.kind === 'synthétique' || s.symbol && (s.symbol.startsWith('R_') || s.symbol.startsWith('1HZ') || s.symbol.includes('BOOM') || s.symbol.includes('CRASH')) ? 'Indices synthétiques Deriv' : s.kind === 'crypto' || s.symbol && s.symbol.includes('USDT') ? 'Crypto-actifs' : 'Forex & Devises';
    (acc[k] = acc[k] || []).push(s);
    return acc;
  }, {})).map(([cat, list]) => {
    const filtres = list.filter(s => !filtreCatalogue || String(s.symbol || '').toLowerCase().includes(filtreCatalogue.toLowerCase()) || String(s.label || '').toLowerCase().includes(filtreCatalogue.toLowerCase()));
    if (!filtres.length) return null;
    return /*#__PURE__*/React.createElement("div", {
      key: cat,
      style: {
        background: 'rgba(148,163,184,.03)',
        padding: 10,
        borderRadius: 8,
        border: '1px solid ' + TT.line
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        fontWeight: 800,
        textTransform: 'uppercase',
        letterSpacing: '.06em',
        color: '#38bdf8',
        marginBottom: 8
      }
    }, cat, " (", filtres.length, ")"), /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
        gap: 8
      }
    }, filtres.map(s => {
      const estActif = actifs.some(a => a.symbol.toUpperCase() === s.symbol.toUpperCase());
      return /*#__PURE__*/React.createElement("div", {
        key: s.symbol,
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 10px',
          borderRadius: 6,
          background: estActif ? 'rgba(56,189,248,0.08)' : 'rgba(0,0,0,0.25)',
          border: `1px solid ${estActif ? '#38bdf8' : 'rgba(148,163,184,0.15)'}`
        }
      }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
        style: {
          fontSize: 12,
          fontWeight: 700,
          color: '#f8fafc'
        }
      }, s.label || s.symbol), /*#__PURE__*/React.createElement("div", {
        style: {
          fontSize: 10,
          color: 'var(--dim)'
        }
      }, s.providerLabel || s.provider, " \xB7 ", s.tv || s.symbol)), /*#__PURE__*/React.createElement("button", {
        className: `btn sm ${estActif ? 'ghost' : ''}`,
        style: {
          padding: '3px 9px',
          fontSize: 10.5,
          borderColor: estActif ? '#ef4444' : '#38bdf8',
          color: estActif ? '#ef4444' : '#0f172a',
          background: estActif ? 'transparent' : '#38bdf8'
        },
        onClick: () => toggleInstrument(s.symbol, !estActif, s)
      }, estActif ? /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
        className: "fas fa-xmark"
      }), " Retirer") : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
        className: "fas fa-plus"
      }), " Activer")));
    })));
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '12px 18px',
      borderTop: '1px solid ' + TT.line,
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      background: 'rgba(15,23,42,.8)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, actifs.length, " instrument(s) actif(s) sur ", meta.symbols ? meta.symbols.length : 0, " disponibles"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setCatalogueOuvert(false)
  }, "Fermer")))), /*#__PURE__*/React.createElement("div", {
    className: "panel workspace-instrument",
    style: {
      padding: '11px 14px',
      marginBottom: 12,
      background: 'var(--panel)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      minWidth: 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 9.5,
      fontWeight: 800,
      letterSpacing: '.1em',
      color: 'var(--dim)',
      textTransform: 'uppercase'
    }
  }, "5trade terminal \xB7 Universal Market Intelligence"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'baseline',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 16
    }
  }, providerLabel), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, cur && cur.label || symbol, " \xB7 ", tf), signal && signal.mode === 'manuel' && signal.strategieAppliquee && /*#__PURE__*/React.createElement(TtPill, {
    tone: "info",
    title: `Verdict limité aux règles de : ${(signal.strategieAppliquee.regles || []).join(', ')}`
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-book",
    style: {
      fontSize: 9
    }
  }), signal.strategieAppliquee.titre), signal && signal.canonicalState && /*#__PURE__*/React.createElement(TtPill, {
    tone: signal.canonicalState === 'BUY' ? 'ok' : signal.canonicalState === 'SELL' ? 'bad' : 'info',
    title: "\xC9tat canonique Signal Engine V2"
  }, signal.canonicalState), signal && signal.smcSummary && /*#__PURE__*/React.createElement(TtPill, {
    tone: "neutral",
    title: "Zones SMC/ICT d\xE9tect\xE9es sur bougies cl\xF4tur\xE9es"
  }, `SMC ${signal.smcSummary.zoneLabel || '—'} · FVG ${signal.smcSummary.fvgCount ?? 0} · OB ${signal.smcSummary.obCount ?? 0}`))), /*#__PURE__*/React.createElement(HorlogeLocale, null), /*#__PURE__*/React.createElement(LatenceCotation, {
    lastUpdate: lastUpdate,
    live: live
  }), /*#__PURE__*/React.createElement(SessionMarcheMetaux, {
    symbol: symbol
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: 'right'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 20,
      fontWeight: 800,
      fontVariantNumeric: 'tabular-nums',
      letterSpacing: '-.02em',
      color: tick && tick.prec !== null && tick.prec !== undefined ? tick.prix > tick.prec ? TT.ok : tick.prix < tick.prec ? TT.bad : '#fff' : '#fff'
    }
  }, ttFmt(prix)), tickRate > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 9.5,
      color: 'var(--dim)'
    }
  }, tickRate, " tick/s")), /*#__PURE__*/React.createElement(LiveStatusIndicator, {
    live: live,
    offline: offline,
    ticks: ticks,
    lastUpdate: lastUpdate,
    onRefresh: load,
    busy: busy
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    type: "button",
    onClick: () => setCatalogueOuvert(true)
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-layer-group",
    "aria-hidden": "true"
  }), " March\xE9s"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    style: {
      padding: '5px 9px'
    },
    onClick: () => setReglages(r => !r),
    title: "March\xE9, unit\xE9 de temps, strat\xE9gie"
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${reglages ? 'fa-xmark' : 'fa-sliders'}`
  }))), reglages && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      paddingTop: 10,
      borderTop: '1px solid ' + TT.line,
      display: 'flex',
      gap: 8,
      alignItems: 'center',
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "March\xE9 analys\xE9",
    style: {
      width: 220
    },
    value: `${provider}|${symbol}`,
    onChange: e => {
      const [pv, sy] = e.target.value.split('|');
      setProvider(pv);
      setSymbol(sy);
    }
  }, Object.entries((meta.symbols || []).reduce((acc, s) => {
    const k = s.providerLabel || 'Marchés';
    (acc[k] = acc[k] || []).push(s);
    return acc;
  }, {})).map(([label, list]) => /*#__PURE__*/React.createElement("optgroup", {
    key: label,
    label: label
  }, list.map(s => /*#__PURE__*/React.createElement("option", {
    key: `${s.provider}|${s.symbol}`,
    value: `${s.provider}|${s.symbol}`
  }, s.tv ? `${s.tv} — ${s.label}` : s.label))))), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Unit\xE9 de temps",
    style: {
      width: 92
    },
    value: tf,
    onChange: e => changerTf(e.target.value)
  }, [...(meta.timeframes || []), ...(window.weeklyDataAvailable?.(provider, symbol) ? ['1w'] : [])].map(t => /*#__PURE__*/React.createElement("option", {
    key: t,
    value: t
  }, t === '1w' ? 'W1 · données' : t))), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Mode d'analyse",
    style: {
      width: 148
    },
    value: mode,
    onChange: e => setMode(e.target.value),
    title: "Auto : l'app combine toutes les r\xE8gles. Manuel : uniquement les r\xE8gles d'une strat\xE9gie de ta base."
  }, /*#__PURE__*/React.createElement("option", {
    value: "auto"
  }, "Analyse auto"), /*#__PURE__*/React.createElement("option", {
    value: "manuel"
  }, "Ma strat\xE9gie")), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Profondeur d'historique",
    style: {
      width: 112
    },
    value: profondeur,
    onChange: e => setProfondeur(Number(e.target.value))
  }, [150, 300, 500, 1000].map(n => /*#__PURE__*/React.createElement("option", {
    key: n,
    value: n
  }, n, " bougies"))), mode === 'manuel' && /*#__PURE__*/React.createElement("div", {
    style: {
      position: 'relative'
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setChoixOuvert(o => !o)
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-list-check"
  }), strategiesChoisies.length ? `${strategiesChoisies.length} stratégie(s)` : 'Choisir'), choixOuvert && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      position: 'absolute',
      zIndex: 60,
      top: '115%',
      left: 0,
      width: 340,
      maxHeight: 320,
      overflowY: 'auto',
      padding: 12
    }
  }, /*#__PURE__*/React.createElement("input", {
    className: "fld",
    placeholder: "Filtrer\u2026",
    value: filtreProfil,
    onChange: e => setFiltreProfil(e.target.value),
    style: {
      width: '100%',
      marginBottom: 8
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 6,
      marginBottom: 8
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setStrategiesChoisies(profils.map(p => p.id))
  }, "Tout"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setStrategiesChoisies([])
  }, "Aucune"), /*#__PURE__*/React.createElement("span", {
    style: {
      marginLeft: 'auto',
      fontSize: 11,
      color: 'var(--dim)',
      alignSelf: 'center'
    }
  }, profils.length, " disponible(s)")), profils.filter(p => !filtreProfil || String(p.titre || '').toLowerCase().includes(filtreProfil.toLowerCase())).map(p => /*#__PURE__*/React.createElement("label", {
    key: p.id,
    style: {
      display: 'flex',
      gap: 8,
      alignItems: 'center',
      padding: '5px 2px',
      fontSize: 12.5,
      cursor: 'pointer'
    }
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: strategiesChoisies.includes(p.id),
    onChange: () => setStrategiesChoisies(l => l.includes(p.id) ? l.filter(x => x !== p.id) : [...l, p.id])
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: 1
    }
  }, p.titre), /*#__PURE__*/React.createElement("span", {
    className: "tag",
    style: {
      fontSize: 10
    }
  }, (p.regles || []).join('+')))), !profils.length && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--dim)'
    }
  }, "Aucune strat\xE9gie dans la base."))), mode === 'manuel' && strategiesChoisies.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 5,
      flexWrap: 'wrap',
      alignItems: 'center'
    }
  }, strategiesChoisies.map(id => {
    const p = profils.find(x => x.id === id);
    return /*#__PURE__*/React.createElement("span", {
      key: id,
      className: "tag",
      style: {
        fontSize: 10.5,
        cursor: 'pointer'
      },
      title: "Cliquer pour retirer",
      onClick: () => setStrategiesChoisies(l => l.filter(x => x !== id))
    }, (p ? p.titre : id).slice(0, 28), /*#__PURE__*/React.createElement("i", {
      className: "fas fa-xmark",
      style: {
        marginLeft: 5
      }
    }));
  })), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setBig(b => !b),
    title: big ? 'Réduire le graphique' : 'Agrandir le graphique'
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${big ? 'fa-compress' : 'fa-expand'}`
  })), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setVue(v => v === 'app' ? 'tradingview' : 'app')
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${vue === 'app' ? 'fa-tv' : 'fa-chart-line'}`
  }), vue === 'app' ? 'TradingView' : 'Vue app'), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    onClick: analyser,
    disabled: busy
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bolt"
  }), "Analyser")))), err && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '10px 14px',
      marginBottom: 12,
      borderColor: 'rgba(239,68,68,.45)',
      color: '#fca5a5',
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 8
    }
  }), /Pas assez de bougies/i.test(err) ? `${err} — marché probablement fermé. Les indices synthétiques (Volatility) et les cryptos cotent 24 h/24.` : err), /*#__PURE__*/React.createElement(WorkspaceTabs, {
    label: "Vue du terminal",
    value: workspaceView,
    onChange: setWorkspaceView,
    items: [['chart', 'Graphique', 'fa-chart-simple'], ['structure', 'Structure', 'fa-diagram-project'], ['strategies', 'Stratégies', 'fa-book'], ['positions', 'Positions', 'fa-wallet']]
  }), /*#__PURE__*/React.createElement("div", {
    className: "workstation-grid workspace-live-grid"
  }, /*#__PURE__*/React.createElement("div", {
    className: "workstation-left"
  }, /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: workspaceView !== 'chart'
  }, /*#__PURE__*/React.createElement(MultiTimeframeBar, {
    currentTf: tf,
    provider: provider,
    symbol: symbol,
    onSelectTf: t => changerTf(t),
    confluence: confluence
  }), /*#__PURE__*/React.createElement("div", {
    className: "chart-pro-panel"
  }, /*#__PURE__*/React.createElement("div", {
    className: "workspace-chart-heading"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h2", null, symbol, " \xB7 ", window.FiveTradeAutoDraw?.labels[tf] || String(tf).toUpperCase()), /*#__PURE__*/React.createElement("p", null, providerLabel, " \xB7 ", offline ? 'Données en cache' : live ? 'Flux connecté' : 'En attente du flux', last ? ` · O ${ttFmt(last.o)} H ${ttFmt(last.h)} L ${ttFmt(last.l)} C ${ttFmt(last.c)}` : '')), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 6,
      alignItems: 'center',
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "btn-group",
    role: "group",
    "aria-label": "Disposition graphiques",
    style: {
      display: 'inline-flex',
      gap: 4
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: `btn ghost sm${chartLayout === '1' ? ' active' : ''}`,
    type: "button",
    style: chartLayout === '1' ? {
      borderColor: '#38bdf8',
      color: '#38bdf8'
    } : undefined,
    onClick: () => setChartLayout('1')
  }, "1 Graphique"), /*#__PURE__*/React.createElement("button", {
    className: `btn ghost sm${chartLayout === '2' ? ' active' : ''}`,
    type: "button",
    style: chartLayout === '2' ? {
      borderColor: '#38bdf8',
      color: '#38bdf8'
    } : undefined,
    onClick: () => setChartLayout('2')
  }, "2 Graphiques"), /*#__PURE__*/React.createElement("button", {
    className: `btn ghost sm${chartLayout === '3' ? ' active' : ''}`,
    type: "button",
    style: chartLayout === '3' ? {
      borderColor: '#38bdf8',
      color: '#38bdf8'
    } : undefined,
    onClick: () => setChartLayout('3'),
    title: "Afficher 3 graphiques Multi-Timeframe sur la m\xEAme paire"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-table-columns",
    "aria-hidden": "true"
  }), " 3 Graphiques MTF")), splitHtf && /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Unit\xE9 sup\xE9rieure HTF",
    value: htf,
    onChange: e => setHtf(e.target.value),
    style: {
      width: 'auto',
      padding: '4px 8px',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("option", {
    value: "1d"
  }, "HTF 1D"), /*#__PURE__*/React.createElement("option", {
    value: "4h"
  }, "HTF 4H"), /*#__PURE__*/React.createElement("option", {
    value: "1h"
  }, "HTF 1H")), chartLayout === '3' && /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Unit\xE9 interm\xE9diaire MTF",
    value: htf2,
    onChange: e => setHtf2(e.target.value),
    style: {
      width: 'auto',
      padding: '4px 8px',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("option", {
    value: "1h"
  }, "MTF 1H"), /*#__PURE__*/React.createElement("option", {
    value: "30m"
  }, "MTF 30M"), /*#__PURE__*/React.createElement("option", {
    value: "15m"
  }, "MTF 15M")), /*#__PURE__*/React.createElement("button", {
    className: `btn ghost sm${showChartTools ? ' active' : ''}`,
    type: "button",
    onClick: () => setShowChartTools(v => !v)
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-sliders",
    "aria-hidden": "true"
  }), " Calques & Outils"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    type: "button",
    onClick: load,
    disabled: busy
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-rotate",
    "aria-hidden": "true"
  }), " Actualiser"))), showChartTools && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    className: "smc-layers-bar"
  }, /*#__PURE__*/React.createElement("span", {
    className: "smc-layers-title"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-layer-group",
    style: {
      color: TT.accent
    }
  }), " STRUCTURE & FLUX"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `layer-btn ${calqueStructure ? 'active' : ''}`,
    onClick: () => setCalqueStructure(!calqueStructure),
    title: "BOS (Break of Structure) & CHoCH (Change of Character)"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-draw-polygon"
  }), " BOS / CHoCH"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `layer-btn ${calqueSweeps ? 'active' : ''}`,
    onClick: () => setCalqueSweeps(!calqueSweeps),
    title: "Prises de liquidit\xE9s (High/Low sweeps & BSL/SSL)"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-water"
  }), " Liquidity sweeps"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `layer-btn ${calqueZones ? 'active' : ''}`,
    onClick: () => setCalqueZones(!calqueZones),
    title: "Order Blocks (OB) & Imbalances Fair Value Gaps (FVG)"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-cube"
  }), " Order blocks / FVG"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `layer-btn ${calqueNiveaux ? 'active' : ''}`,
    onClick: () => setCalqueNiveaux(!calqueNiveaux),
    title: "Niveaux cl\xE9s d'ex\xE9cution (Entr\xE9e, SL, TP1, TP2)"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-crosshairs"
  }), " Niveaux du signal"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `layer-btn ${calqueOrderFlow ? 'active' : ''}`,
    onClick: () => setCalqueOrderFlow(!calqueOrderFlow),
    title: "Profil estim\xE9 des volumes disponibles sur ce flux, pas un carnet d\u2019ordres institutionnel"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-chart-simple"
  }), " Profil de volume / POC"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `layer-btn ${calqueTpo ? 'active' : ''}`,
    "aria-pressed": calqueTpo,
    onClick: () => setCalqueTpo(x => !x),
    title: "Occurrences par prix sur bougies cl\xF4tur\xE9es, sans volume ni signal"
  }, "Profil temporel TPO"), calqueTpo && /*#__PURE__*/React.createElement("small", {
    role: "status",
    "data-testid": "chart-tpo-status"
  }, chartTpo ? `TPO · ${symbol} · ${providerLabel} · ${tf} · ${chartTpo.sampleCandles} clôtures · sans volume` : 'Profil temporel indisponible pour ces bougies'), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `layer-btn ${calqueEma ? 'active' : ''}`,
    "aria-pressed": calqueEma,
    onClick: () => setCalqueEma(x => !x),
    title: "Moyennes calcul\xE9es sur les cl\xF4tures, jamais sur la bougie ouverte"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-wave-square"
  }), " EMA 9 / 21"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: `layer-btn ${calqueAutoDraw ? 'active' : ''}`,
    "aria-pressed": calqueAutoDraw,
    onClick: () => setCalqueAutoDraw(x => !x),
    title: "Trac\xE9s locaux sur les bougies cl\xF4tur\xE9es de l\u2019unit\xE9 affich\xE9e, sans signal automatique"
  }, "Trac\xE9s auto \xB7 ", window.FiveTradeAutoDraw?.labels[tf] || tf), calqueEma && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#fbbf24'
    }
  }, "EMA 9"), " \xB7 ", /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#38bdf8'
    }
  }, "EMA 21"), " \xB7 cl\xF4tures")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: 10,
      padding: '7px 14px',
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#2dd4bf'
    }
  }, "Support / demande"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#fb7185'
    }
  }, "R\xE9sistance / offre"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#c084fc'
    }
  }, "\u25B2 Liquidit\xE9 prise"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#60a5fa'
    }
  }, "Triangle possible"), /*#__PURE__*/React.createElement("span", null, "Trac\xE9s locaux \u2260 signaux qualifi\xE9s")), calqueAutoDraw && /*#__PURE__*/React.createElement("details", {
    style: {
      padding: '8px 14px',
      borderBottom: '1px solid var(--border)'
    }
  }, /*#__PURE__*/React.createElement("summary", null, "Calques des trac\xE9s automatiques"), /*#__PURE__*/React.createElement("div", {
    role: "group",
    "aria-label": "Calques des trac\xE9s automatiques",
    style: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 8
    }
  }, CHART_GEOMETRY_LAYERS.map(([key, label]) => /*#__PURE__*/React.createElement("button", {
    key: key,
    type: "button",
    className: `layer-btn ${geometry[key] ? 'active' : ''}`,
    "aria-pressed": geometry[key],
    onClick: () => setGeometry(v => ({
      ...v,
      [key]: !v[key]
    }))
  }, label)), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "layer-btn",
    onClick: () => setGeometry(Object.fromEntries(CHART_GEOMETRY_LAYERS.map(([key]) => [key, true])))
  }, "Tout afficher"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "layer-btn",
    onClick: () => setGeometry(Object.fromEntries(CHART_GEOMETRY_LAYERS.map(([key]) => [key, false])))
  }, "Tout masquer"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "layer-btn",
    onClick: () => setGeometry(DEFAULT_GEOMETRY_LAYERS)
  }, "R\xE9initialiser")), geometry.crt && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 8,
      marginTop: 8
    }
  }, /*#__PURE__*/React.createElement("label", null, "R\xE9f\xE9rence CRT ", /*#__PURE__*/React.createElement("select", {
    "aria-label": "R\xE9f\xE9rence CRT",
    value: referenceTf,
    onChange: e => setCrtReference(e.target.value)
  }, /*#__PURE__*/React.createElement("option", {
    value: ""
  }, "Unit\xE9 du graphique"), referenceOptions.map(x => /*#__PURE__*/React.createElement("option", {
    key: x,
    value: x
  }, window.FiveTradeAutoDraw.labels[x] || 'W1')))), crtProjection?.reason && /*#__PURE__*/React.createElement("small", {
    role: "status"
  }, crtProjection.reason))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      flexWrap: 'wrap',
      gap: 8,
      padding: '10px 14px 6px',
      borderBottom: '1px solid var(--border)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'baseline',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement(TtLabel, null, "Graphique Pro"), last && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--muted)',
      fontFamily: 'monospace'
    }
  }, "O: ", ttFmt(last.o), " \xB7 H: ", ttFmt(last.h), " \xB7 L: ", ttFmt(last.l), " \xB7 C: ", ttFmt(last.c))), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      fontFamily: 'monospace'
    }
  }, report ? `${report.candles} bougies · ATR(14): ${report.atr14}` : '')), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      flexWrap: 'wrap',
      alignItems: 'center',
      padding: '8px 14px',
      borderBottom: '1px solid var(--border)',
      background: 'var(--panel2)'
    }
  }, /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      flex: '1 1 240px',
      margin: 0,
      padding: '6px 10px',
      fontSize: 12
    },
    value: aiPrompt,
    onChange: e => setAiPrompt(e.target.value),
    placeholder: "Demander \xE0 l'IA de tracer sur le graphique (ex: OB, FVG, supports, SL/TP)..."
  }), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn sm primary",
    disabled: aiBusy,
    onClick: async () => {
      setAiBusy(true);
      try {
        const r = await api('/chart/ai-annotate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            symbol,
            tf,
            provider,
            instruction: aiPrompt
          })
        });
        const d = await r.json().catch(() => ({}));
        if (r.ok && d.annotations) setAiAnnotations(d.annotations);
      } finally {
        setAiBusy(false);
      }
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-wand-magic-sparkles",
    style: {
      marginRight: 5
    }
  }), aiBusy ? 'Tracé IA…' : 'IA : Identifier & Tracer'), aiAnnotations && /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn sm ghost",
    disabled: aiBusy,
    onClick: async () => {
      await api(`/chart/annotations?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}&provider=${encodeURIComponent(provider)}`, {
        method: 'DELETE'
      }).catch(() => {});
      setAiAnnotations(null);
    }
  }, "Effacer trac\xE9s IA"), aiAnnotations?.summary && /*#__PURE__*/React.createElement("div", {
    style: {
      width: '100%',
      fontSize: 11.5,
      color: '#c4b5fd',
      display: 'flex',
      flexDirection: 'column',
      gap: 6
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-robot",
    style: {
      marginRight: 6
    }
  }), aiAnnotations.summary), aiAnnotations?.mtf?.timeframes?.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 6,
      flexWrap: 'wrap',
      alignItems: 'center'
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: aiAnnotations.mtf.alignment === 'ALIGNED' ? 'rgba(16,185,129,.16)' : aiAnnotations.mtf.alignment === 'CONFLICT' ? 'rgba(239,68,68,.16)' : 'rgba(245,158,11,.16)',
      color: aiAnnotations.mtf.alignment === 'ALIGNED' ? 'var(--green)' : aiAnnotations.mtf.alignment === 'CONFLICT' ? '#f87171' : '#fbbf24'
    }
  }, "MTF: ", aiAnnotations.mtf.alignment), aiAnnotations.mtf.timeframes.map((m, idx) => /*#__PURE__*/React.createElement("span", {
    key: idx,
    className: "badge",
    style: {
      background: 'var(--panel2)',
      color: m.bias === 'BULLISH' ? '#34d399' : m.bias === 'BEARISH' ? '#f87171' : 'var(--muted)',
      border: '1px solid var(--border)'
    }
  }, m.tf.toUpperCase(), ": ", m.bias, m.rsi14 != null ? ` · RSI ${m.rsi14}` : '', m.patternsCount ? ` · ${m.patternsCount} motif(s)` : '')), aiAnnotations.fundamental && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: aiAnnotations.fundamental.calendarOk ? 'rgba(59,130,246,.12)' : 'rgba(239,68,68,.16)',
      color: aiAnnotations.fundamental.calendarOk ? '#93c5fd' : '#f87171'
    }
  }, "News: ", aiAnnotations.fundamental.calendarOk ? 'OK' : 'BLOQUÉ'), aiAnnotations.strategies?.length > 0 && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(167,139,250,.14)',
      color: '#c4b5fd'
    }
  }, aiAnnotations.strategies.filter(s => s.qualifieeOOS).length, "/", aiAnnotations.strategies.length, " strat. OOS"))))), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: 10
    }
  }, vue === 'app' ? /*#__PURE__*/React.createElement("div", {
    className: chartLayout === '3' ? 'mtf-3-grid' : undefined,
    style: chartLayout === '2' ? {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
      gap: 10
    } : undefined
  }, splitHtf && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      fontWeight: 600,
      color: '#93c5fd',
      marginBottom: 4
    }
  }, symbol, " \xB7 HTF ", htf.toUpperCase()), /*#__PURE__*/React.createElement(PriceChart, {
    candles: htfData.scope === `${symbol}|${provider}|${htf}` ? htfData.candles : [],
    report: htfData.scope === `${symbol}|${provider}|${htf}` ? htfData.report : null,
    levels: htfData.scope === `${symbol}|${provider}|${htf}` && htfData.report ? htfData.report.levels : [],
    signal: null,
    syncTime: syncTime,
    onCrosshairTime: setSyncTime,
    height: big ? 460 : chartLayout === '3' ? 380 : 360,
    symbol: symbol,
    tf: htf,
    provider: provider,
    calques: {
      autoDraw: calqueAutoDraw,
      geometry,
      structure: calqueStructure,
      sweeps: calqueSweeps,
      zones: calqueZones,
      niveaux: calqueNiveaux,
      orderflow: false,
      tpo: false,
      ema: calqueEma
    }
  })), chartLayout === '3' && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      fontWeight: 600,
      color: '#fbbf24',
      marginBottom: 4
    }
  }, symbol, " \xB7 MTF ", htf2.toUpperCase()), /*#__PURE__*/React.createElement(PriceChart, {
    candles: htf2Data.scope === `${symbol}|${provider}|${htf2}` ? htf2Data.candles : [],
    report: htf2Data.scope === `${symbol}|${provider}|${htf2}` ? htf2Data.report : null,
    levels: htf2Data.scope === `${symbol}|${provider}|${htf2}` && htf2Data.report ? htf2Data.report.levels : [],
    signal: null,
    syncTime: syncTime,
    onCrosshairTime: setSyncTime,
    height: big ? 460 : 380,
    symbol: symbol,
    tf: htf2,
    provider: provider,
    calques: {
      autoDraw: calqueAutoDraw,
      geometry,
      structure: calqueStructure,
      sweeps: calqueSweeps,
      zones: calqueZones,
      niveaux: calqueNiveaux,
      orderflow: false,
      tpo: false,
      ema: calqueEma
    }
  })), /*#__PURE__*/React.createElement("div", null, splitHtf && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      fontWeight: 600,
      color: '#34d399',
      marginBottom: 4
    }
  }, symbol, " \xB7 LTF ", tf.toUpperCase()), /*#__PURE__*/React.createElement(PriceChart, {
    candles: observedChartScope === chartScope ? candles : [],
    report: observedChartScope === chartScope ? report : null,
    levels: observedChartScope === chartScope && report ? report.levels : [],
    signal: observedChartScope === chartScope ? meilleurSetup || decision && decision.signal : null,
    tpoProfile: chartTpo,
    aiAnnotations: aiAnnotations?.symbol === symbol && aiAnnotations?.tf === tf && aiAnnotations?.provider === provider ? aiAnnotations : null,
    engineZones: observedChartScope === chartScope ? decisionSnapshot?.engineZones || decision?.engineZones || null : null,
    syncTime: splitHtf ? syncTime : null,
    onCrosshairTime: splitHtf ? setSyncTime : null,
    onNeedMoreHistory: handleNeedMoreHistory,
    onCreateOrder: ord => onToJournal && onToJournal({
      pair: symbol,
      direction: ord.direction,
      entry: ord.entry,
      stop: ord.stop,
      target1: ord.target1,
      timeframe: tf,
      reason: `Position tracée sur ${symbol} (${tf}) · R:R ${ord.rr}`
    }),
    height: big ? etroi ? 460 : 620 : etroi ? 300 : splitHtf ? 360 : 430,
    symbol: symbol,
    tf: tf,
    provider: provider,
    crtProjection: crtProjection,
    calques: {
      autoDraw: calqueAutoDraw,
      geometry,
      structure: calqueStructure,
      sweeps: calqueSweeps,
      zones: calqueZones,
      niveaux: calqueNiveaux,
      orderflow: calqueOrderFlow,
      tpo: calqueTpo,
      ema: calqueEma
    }
  }))) : /*#__PURE__*/React.createElement(TradingViewChart, {
    symbole: cur && cur.tv,
    tf: tf,
    height: big ? etroi ? 460 : 620 : etroi ? 300 : 430
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '8px 14px',
      borderTop: '1px solid var(--border)',
      background: 'rgba(15,23,42,.35)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: mergedLiveEvents.length ? 6 : 0
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      fontWeight: 700,
      letterSpacing: '.06em',
      color: 'var(--dim)',
      textTransform: 'uppercase'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-stream",
    style: {
      marginRight: 6,
      color: TT.accent
    }
  }), "Journal live des \xE9v\xE9nements \xB7 ", symbol), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)'
    }
  }, liveWatches.length ? `${liveWatches.length} zone(s) sous surveillance` : 'Lecture live MTF')), mergedLiveEvents.length > 0 ? /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 4,
      maxHeight: 112,
      overflowY: 'auto'
    }
  }, mergedLiveEvents.map((ev, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      fontSize: 11,
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontFamily: 'monospace',
      fontSize: 10,
      color: 'var(--dim)'
    }
  }, new Date(ev.at).toLocaleTimeString('fr-FR', {
    hour12: false
  })), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 9.5,
      background: ev.tone === 'ok' ? 'rgba(16,185,129,.16)' : ev.tone === 'bad' ? 'rgba(239,68,68,.16)' : ev.tone === 'warn' ? 'rgba(245,158,11,.16)' : 'rgba(59,130,246,.14)',
      color: ev.tone === 'ok' ? '#34d399' : ev.tone === 'bad' ? '#f87171' : ev.tone === 'warn' ? '#fbbf24' : '#93c5fd'
    }
  }, ev.type), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: 1,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap'
    }
  }, ev.label)))) : /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, "Aucun \xE9v\xE9nement de transition re\xE7u sur cette session.")))), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: workspaceView !== 'positions'
  }, /*#__PURE__*/React.createElement(PositionsGestion, null), /*#__PURE__*/React.createElement(PlansAttente, {
    symbol: symbol
  })), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: workspaceView !== 'structure'
  }, /*#__PURE__*/React.createElement(LiveIntelligencePanel, {
    key: chartScope + ':' + paramsCommuns(),
    symbol: symbol,
    tf: tf,
    provider: provider,
    candles: observedChartScope === chartScope ? candles : [],
    tick: tick,
    snapshot: decisionSnapshot?.requestKey === paramsCommuns() ? decisionSnapshot : null,
    offline: offline || observedChartScope !== chartScope
  }), /*#__PURE__*/React.createElement(MultiTimeframeMatrix, {
    confluence: confluence
  }), /*#__PURE__*/React.createElement(MarketStructurePanel, {
    carte: decision && decision.carte,
    report: report
  }), /*#__PURE__*/React.createElement(OrderFlowPanel, {
    report: report
  })), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: workspaceView !== 'strategies'
  }, /*#__PURE__*/React.createElement(StrategyAlignmentPanel, {
    snapshot: decisionSnapshot?.requestKey === paramsCommuns() ? decisionSnapshot : null,
    symbol: symbol,
    tf: tf,
    provider: provider
  }), /*#__PURE__*/React.createElement(StrategyMonitor, {
    playbooks: playbooks,
    signaux: decision && decision.signaux || [],
    statuts: statuts,
    filtre: filtre,
    setFiltre: setFiltre,
    typeTrade: typeTrade,
    setTypeTrade: setTypeTrade
  }), /*#__PURE__*/React.createElement(SignalHistory, {
    journal: journal
  }))), /*#__PURE__*/React.createElement("div", {
    className: "workstation-right"
  }, (() => {
    const activeWatch = liveWatches[0] || null;
    const stateLabels = {
      DETECTED: {
        txt: 'Détecté',
        tone: 'info'
      },
      APPROACHING: {
        txt: 'Approche',
        tone: 'warn'
      },
      ZONE_REACHED: {
        txt: 'Zone atteinte',
        tone: 'ok'
      },
      AWAITING_CONFIRMATION: {
        txt: 'Attente de clôture',
        tone: 'warn'
      },
      CONFIRMED: {
        txt: 'Confirmé',
        tone: 'ok'
      },
      PUBLISHED: {
        txt: 'Publié',
        tone: 'ok'
      },
      INVALIDATED: {
        txt: 'Invalidé',
        tone: 'bad'
      },
      EXPIRED: {
        txt: 'Expiré',
        tone: 'neutral'
      }
    };
    const st = activeWatch ? stateLabels[activeWatch.state] || {
      txt: activeWatch.state,
      tone: 'info'
    } : meilleurSetup ? {
      txt: 'Configuration détectée',
      tone: 'info'
    } : {
      txt: 'En observation',
      tone: 'neutral'
    };
    const mtfRows = Array.isArray(marketIntel?.roles) ? marketIntel.roles : [];
    // Aucune unité ni direction ne doit être inventée lorsque le profil
    // du moteur n'a pas encore répondu.
    return /*#__PURE__*/React.createElement("div", {
      className: "panel workspace-situation",
      style: {
        padding: '16px'
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 8,
        gap: 6,
        flexWrap: 'wrap'
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 11,
        fontWeight: 800,
        letterSpacing: '.08em',
        color: '#38bdf8',
        textTransform: 'uppercase'
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-satellite-dish",
      style: {
        marginRight: 6
      }
    }), "Situation Live"), /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        gap: 4,
        alignItems: 'center',
        flexWrap: 'wrap'
      }
    }, [['SWING', 'Swing'], ['INTRADAY', 'Intraday'], ['H4_M15', 'H4/M15'], ['SCALP', 'Scalp']].map(([k, lbl]) => /*#__PURE__*/React.createElement("button", {
      key: k,
      type: "button",
      onClick: () => setMtfProfile(k),
      style: {
        padding: '2px 6px',
        fontSize: 9.5,
        fontWeight: 700,
        borderRadius: 4,
        cursor: 'pointer',
        border: '1px solid var(--border)',
        background: mtfProfile === k ? 'rgba(56,189,248,.2)' : 'transparent',
        color: mtfProfile === k ? '#38bdf8' : 'var(--dim)'
      }
    }, lbl)), /*#__PURE__*/React.createElement(TtPill, {
      tone: st.tone,
      title: "\xC9tat du cycle de surveillance (distinct d\u2019un signal publi\xE9)"
    }, st.txt))), /*#__PURE__*/React.createElement("div", {
      className: "workspace-mtf-rows"
    }, !mtfRows.length && /*#__PURE__*/React.createElement("p", {
      className: "research-muted"
    }, "Alignement du profil non disponible."), mtfRows.map((m, idx) => /*#__PURE__*/React.createElement("div", {
      key: idx,
      className: "workspace-mtf-row"
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontWeight: 700,
        color: 'var(--txt)'
      }
    }, String(m.tf || '').toUpperCase()), /*#__PURE__*/React.createElement("div", {
      style: {
        color: m.bias === 'BULLISH' || m.bias === 'HAUSSIER' ? 'var(--ok)' : m.bias === 'BEARISH' || m.bias === 'BAISSIER' ? 'var(--bad)' : 'var(--dim)',
        fontSize: 10
      }
    }, m.bias || '—'), m.role && /*#__PURE__*/React.createElement("div", {
      className: "workspace-mtf-role"
    }, m.role), m.status && /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 9,
        color: m.awaitingClose ? 'var(--warn)' : 'var(--info)'
      }
    }, m.status)))), marketIntel?.commentary?.summary && /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: 'var(--muted)',
        padding: '7px 9px',
        borderRadius: 6,
        background: 'var(--panel2)',
        border: '1px solid var(--border)',
        marginBottom: activeWatch ? 8 : 0
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 4,
        gap: 6,
        flexWrap: 'wrap'
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        fontWeight: 800,
        color: 'var(--purple-readable)',
        letterSpacing: '.04em',
        textTransform: 'uppercase'
      }
    }, "5Trade Intelligence \xB7 Raisonnement"), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 9.5,
        color: 'var(--dim)'
      }
    }, marketIntel.priceAction?.regime || '—', marketIntel.reversal ? ` · Retournement ${marketIntel.reversal.currentStep}/7` : '')), marketIntel.reasoning ? /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'grid',
        gap: 3
      }
    }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--txt)'
      }
    }, "Observation :"), " ", marketIntel.reasoning.observation), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--txt)'
      }
    }, "Analyse :"), " ", marketIntel.reasoning.analyse), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--txt)'
      }
    }, "Interpr\xE9tation :"), " ", marketIntel.reasoning.interpretation), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--warn)'
      }
    }, "D\xE9cision :"), " ", marketIntel.reasoning.decision), marketIntel.reasoning.statusPills && /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        gap: 4,
        flexWrap: 'wrap',
        marginTop: 4
      }
    }, /*#__PURE__*/React.createElement("span", {
      className: "badge",
      style: {
        fontSize: 9,
        background: 'rgba(16,185,129,.14)',
        color: 'var(--ok)'
      }
    }, "Tech : ", marketIntel.reasoning.statusPills.analyseTechnique), /*#__PURE__*/React.createElement("span", {
      className: "badge",
      style: {
        fontSize: 9,
        background: 'rgba(245,158,11,.14)',
        color: 'var(--warn)'
      }
    }, "MTF : ", marketIntel.reasoning.statusPills.alignementMtf), /*#__PURE__*/React.createElement("span", {
      className: "badge",
      style: {
        fontSize: 9,
        background: 'rgba(56,189,248,.14)',
        color: 'var(--info)'
      }
    }, "Conf : ", marketIntel.reasoning.statusPills.confirmation), /*#__PURE__*/React.createElement("span", {
      className: "badge",
      style: {
        fontSize: 9,
        background: 'rgba(148,163,184,.16)',
        color: 'var(--muted)'
      }
    }, "Signal : ", marketIntel.reasoning.statusPills.signal))) : /*#__PURE__*/React.createElement("div", null, marketIntel.commentary.summary), (marketIntel.candlestick?.patterns?.length > 0 || marketIntel.chartPatterns?.length > 0) && /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        gap: 4,
        flexWrap: 'wrap',
        marginTop: 5
      }
    }, (marketIntel.candlestick?.patterns || []).map((p, idx) => /*#__PURE__*/React.createElement("span", {
      key: `cp_${idx}`,
      className: "badge",
      style: {
        fontSize: 9,
        background: 'rgba(167,139,250,.15)',
        color: '#c4b5fd'
      }
    }, p.name)), (marketIntel.chartPatterns || []).map((p, idx) => /*#__PURE__*/React.createElement("span", {
      key: `gp_${idx}`,
      className: "badge",
      style: {
        fontSize: 9,
        background: 'rgba(56,189,248,.14)',
        color: '#7dd3fc'
      }
    }, p.kind)))), activeWatch ? /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: 'var(--muted)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
        paddingTop: 6,
        borderTop: '1px solid var(--border)'
      }
    }, /*#__PURE__*/React.createElement("span", null, "Zone ", activeWatch.direction, ": ", /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--text)'
      }
    }, ttFmt(activeWatch.zoneLow), " \u2013 ", ttFmt(activeWatch.zoneHigh))), activeWatch.invalidation != null && /*#__PURE__*/React.createElement("span", null, "Inv: ", ttFmt(activeWatch.invalidation)), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: 'var(--dim)'
      }
    }, activeWatch.contract?.setup_id || activeWatch.id, " \xB7 surveillance \u2260 signal"), /*#__PURE__*/React.createElement("button", {
      type: "button",
      className: "btn ghost sm",
      style: {
        padding: '2px 8px',
        fontSize: 10
      },
      onClick: async () => {
        await api(`/setups/watches/${encodeURIComponent(activeWatch.id)}`, {
          method: 'DELETE'
        }).catch(() => {});
        setLiveWatches(prev => prev.filter(w => w.id !== activeWatch.id));
      }
    }, "Arr\xEAter")) : (meilleurSetup?.levels?.entry && Number.isFinite(meilleurSetup.levels.entry) || report?.atr14 && prix) && /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        paddingTop: 8,
        marginTop: 8,
        borderTop: '1px solid var(--border)'
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10.5,
        color: 'var(--dim)'
      }
    }, "Alertes approche opt-in (hors signal)"), /*#__PURE__*/React.createElement("button", {
      type: "button",
      className: "btn ghost sm",
      style: {
        padding: '3px 9px',
        fontSize: 10.5
      },
      onClick: async () => {
        const atr = Number(report?.atr14) || Number(prix) * 0.002;
        const entry = Number(meilleurSetup?.levels?.entry || prix);
        const dir = (meilleurSetup?.sens || sensAffiche || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
        const zoneLow = Number((entry - atr * 0.25).toFixed(4));
        const zoneHigh = Number((entry + atr * 0.25).toFixed(4));
        const invalidation = dir === 'BUY' ? Number((zoneLow - atr).toFixed(4)) : Number((zoneHigh + atr).toFixed(4));
        const r = await api('/setups/watches', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            symbol,
            provider,
            tf,
            direction: dir,
            zoneLow,
            zoneHigh,
            approachDistance: Number((atr * 0.6).toFixed(4)),
            invalidation,
            notifyOnApproach: true,
            timeframeProfile: ['H4', 'H1', 'M15', 'M5']
          })
        }).catch(() => null);
        const d = r && r.ok ? await r.json().catch(() => null) : null;
        if (d?.success && d.watch) {
          setLiveWatches(prev => [d.watch, ...prev]);
          setLiveEvents(prev => [{
            at: Date.now(),
            type: 'WATCH',
            label: `Surveillance opt-in activée (${dir})`,
            tone: 'info'
          }, ...prev].slice(0, 8));
        }
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-bell",
      style: {
        marginRight: 5
      }
    }), "Surveiller zone (opt-in)")));
  })(), /*#__PURE__*/React.createElement(LiveDecisionCenter, {
    decision: decision,
    sse: sse,
    price: prix,
    at: decision && decision.at || last && last.t,
    symbol: symbol,
    tf: tf,
    providerLabel: providerLabel,
    confluence: confluence
  }), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: workspaceView !== 'structure'
  }, /*#__PURE__*/React.createElement(LiquidityRadar, {
    report: report,
    price: prix,
    symbol: symbol,
    tf: tf,
    offline: offline
  }), /*#__PURE__*/React.createElement(OpportunityRadar, {
    statuts: statuts,
    actifs: actifs,
    onSelect: (sym, prov, unit) => {
      setSymbol(sym);
      setProvider(prov);
      setTf(unit);
    }
  }), /*#__PURE__*/React.createElement(MarketStructureCard, {
    decision: decision,
    signal: meilleurSetup,
    report: report,
    price: prix,
    symbol: symbol,
    tf: tf
  })), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: !['chart', 'positions'].includes(workspaceView)
  }, /*#__PURE__*/React.createElement(TradeSetupCard, {
    signal: meilleurSetup,
    decision: decision || (sse && sse.decision ? sse : null),
    sens: sensAffiche,
    onToJournal: onToJournal,
    symbol: symbol,
    tf: tf,
    provider: provider,
    providerLabel: providerLabel
  })), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: workspaceView !== 'strategies'
  }, /*#__PURE__*/React.createElement(SignalExplanation, {
    trace: decision && decision.trace || sse && sse.trace,
    decision: decision,
    signal: verdict
  })))), /*#__PURE__*/React.createElement(WorkstationMetrics, {
    activeCount: actifs.length,
    price: prix,
    live: live,
    offline: offline,
    tickRate: tickRate,
    decision: decision,
    symbol: symbol
  }), vocabulaire && vocabulaire.length > 0 && /*#__PURE__*/React.createElement("details", {
    className: "panel",
    style: {
      padding: '12px 15px',
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("summary", {
    style: {
      cursor: 'pointer',
      fontSize: 12.5,
      fontWeight: 700
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-list-check",
    style: {
      marginRight: 8,
      color: TT.info
    }
  }), "Termes v\xE9rifi\xE9s sur ce graphique", ' · ', vocabulaire.filter(t => t.present).length, "/", vocabulaire.length), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 4,
      marginTop: 8
    }
  }, vocabulaire.map(t => /*#__PURE__*/React.createElement("div", {
    key: t.sigle,
    style: {
      display: 'flex',
      gap: 10,
      alignItems: 'baseline',
      fontSize: 12,
      opacity: t.present ? 1 : 0.45
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${t.present ? 'fa-circle-check' : 'fa-circle-minus'}`,
    style: {
      width: 12,
      color: t.present ? TT.ok : TT.neu,
      fontSize: 10
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      width: 104,
      color: t.present ? '#93c5fd' : 'var(--muted)'
    }
  }, t.sigle), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: 1,
      color: 'var(--muted)'
    }
  }, t.valeur || t.lecture))))), /*#__PURE__*/React.createElement(AgentBriefingCard, null), result && /*#__PURE__*/React.createElement(Result, {
    result: result
  }));
}

/* ══════════════ JOURNAL DE TRADES ══════════════ */

const TRADE_R = {
  win: {
    label: 'Gain',
    color: '#10b981',
    bg: 'rgba(16,185,129,.13)',
    icon: 'fa-arrow-trend-up'
  },
  loss: {
    label: 'Perte',
    color: '#ef4444',
    bg: 'rgba(239,68,68,.13)',
    icon: 'fa-arrow-trend-down'
  },
  breakeven: {
    label: 'Neutre',
    color: '#94a3b8',
    bg: 'rgba(148,163,184,.13)',
    icon: 'fa-equals'
  }
};
function ResultBadge({
  result,
  status
}) {
  if (status === 'open') {
    return /*#__PURE__*/React.createElement("span", {
      className: "badge",
      style: {
        background: 'rgba(37,99,235,.14)',
        color: '#7cb2ff'
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-hourglass-half"
    }), "en cours");
  }
  const s = TRADE_R[result] || {
    label: result || '—',
    color: '#94a3b8',
    bg: 'rgba(148,163,184,.13)',
    icon: 'fa-circle'
  };
  return /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: s.bg,
      color: s.color
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${s.icon}`
  }), s.label);
}

// ── Journal des SIGNAUX (suivi automatique des issues) ──────────────────
// Différent du journal de trades : ici personne ne saisit rien. Chaque signal
// émis par le moteur est enregistré avec ses niveaux, puis réévalué sur les
// bougies suivantes. On voit donc si l'objectif 1 a été atteint, si le stop a
// été touché, ou si le prix est revenu au point d'entrée (BE).
// ── Statut EN DIRECT des stratégies ────────────────────────────────────────
// Le journal ne montre que les signaux PUBLIÉS. Or le moteur évalue chaque
// marché à chaque cycle, même quand il ne publie rien : c'est ce statut-là
// (VALID / WAITING / INVALID / NO_DATA) qui dit ce qu'il pense maintenant.
function StatutDirectPanel() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const charger = async () => {
    try {
      const r = await (await api('/live/statuts')).json();
      if (!r.success) throw new Error(r.error || 'lecture impossible');
      setData(r);
      setErr('');
    } catch (e) {
      setData(null);
      setErr(e.message);
    }
  };
  useEffect(() => {
    charger();
    const t = setInterval(charger, 30000);
    return () => clearInterval(t);
  }, []);
  const teinte = {
    VALID: '#34d399',
    WAITING: '#fbbf24',
    INVALID: '#f87171',
    NO_DATA: '#94a3b8'
  };
  const libelle = {
    VALID: 'Valide',
    WAITING: 'En attente',
    INVALID: 'Invalidé',
    NO_DATA: 'Pas de données'
  };
  // DIRECTION et DÉCISION sont deux informations différentes : l'une dit ce que
  // la stratégie voit, l'autre ce que le moteur autorise. « En attente » est un
  // état de décision — il ne doit jamais tenir lieu de direction.
  const dirDe = s => {
    const d = String(s.direction || '').toUpperCase();
    if (d === 'BUY' || d === 'LONG' || d === 'ACHAT') return 'BUY';
    if (d === 'SELL' || d === 'SHORT' || d === 'VENTE') return 'SELL';
    if (d === 'NEUTRAL' || d === 'NEUTRE') return 'NEUTRAL';
    return 'UNKNOWN';
  };
  const teinteDir = {
    BUY: '#34d399',
    SELL: '#f87171',
    NEUTRAL: '#94a3b8',
    UNKNOWN: '#fbbf24'
  };
  const surv = data && data.surveillance;
  const rows = Array.isArray(data?.statuts) ? data.statuts : [];
  const statuts = rows.filter(s => s.frais === true);
  const historique = Array.isArray(data?.historique) ? data.historique : rows.filter(s => s.frais !== true);
  const age = ms => ms === null || ms === undefined ? '—' : ms < 60000 ? Math.round(ms / 1000) + ' s' : ms < 3600000 ? Math.round(ms / 60000) + ' min' : Math.round(ms / 3600000) + ' h';
  const table = (lignes, ancienne = false) => /*#__PURE__*/React.createElement("div", {
    style: {
      overflowX: 'auto'
    }
  }, /*#__PURE__*/React.createElement("table", {
    style: {
      width: '100%',
      borderCollapse: 'collapse',
      fontSize: 11.5
    }
  }, /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", {
    style: {
      color: 'var(--muted)',
      textAlign: 'left'
    }
  }, /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px 4px 0'
    }
  }, "March\xE9"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px'
    }
  }, "Unit\xE9"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px'
    }
  }, "Strat\xE9gie"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px'
    },
    title: "Ce que la strat\xE9gie voit : BUY, SELL, NEUTRAL ou UNKNOWN"
  }, "Direction"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px'
    },
    title: "Ce que le moteur autorise : valid\xE9, en attente, rejet\xE9"
  }, "D\xE9cision"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px'
    }
  }, "Conditions"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px'
    }
  }, "Manquantes"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px'
    }
  }, "\xC2ge"))), /*#__PURE__*/React.createElement("tbody", null, lignes.slice(0, 40).map((s, i) => /*#__PURE__*/React.createElement("tr", {
    key: i,
    style: {
      borderTop: '1px solid rgba(148,163,184,.12)'
    }
  }, /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '5px 8px 5px 0',
      color: '#fff'
    }
  }, s.symbole), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '5px 8px',
      color: 'var(--muted)'
    }
  }, s.timeframe || '—'), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '5px 8px',
      color: 'var(--muted)'
    }
  }, s.strategie, s.version ? ' · v' + s.version : ''), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '5px 8px'
    }
  }, (() => {
    const d = dirDe(s);
    return /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        fontWeight: 600,
        padding: '2px 7px',
        borderRadius: 4,
        background: teinteDir[d] + '1c',
        color: teinteDir[d],
        border: '1px solid ' + teinteDir[d] + '44'
      }
    }, d === 'BUY' ? 'BUY ↗' : d === 'SELL' ? 'SELL ↘' : d === 'NEUTRAL' ? 'NEUTRAL ·' : 'UNKNOWN ?');
  })()), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '5px 8px'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10,
      padding: '2px 7px',
      borderRadius: 999,
      background: (teinte[s.statut] || '#94a3b8') + '22',
      color: teinte[s.statut] || '#94a3b8'
    }
  }, libelle[s.statut] || s.statut)), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '5px 8px',
      color: 'var(--muted)'
    }
  }, s.conditionTotal ? s.conditionRemplies + '/' + s.conditionTotal : '—'), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '5px 8px',
      color: s.obligatoiresManquantes.length ? '#f87171' : 'var(--muted)'
    }
  }, s.obligatoiresManquantes.length ? s.obligatoiresManquantes.join(', ') : '—'), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '5px 8px',
      color: ancienne ? '#fbbf24' : 'var(--muted)'
    }
  }, age(s.ageMs), ancienne ? ' depuis l’évaluation' : ''))))));
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '14px 18px',
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-satellite-dish",
    style: {
      color: surv && surv.active ? '#34d399' : '#94a3b8'
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13.5,
      color: '#fff'
    }
  }, "Statut en direct"), surv && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: surv.active ? 'rgba(34,211,138,.14)' : 'rgba(148,163,184,.12)',
      color: surv.active ? '#34d399' : 'var(--muted)'
    }
  }, surv.active ? 'surveillance configurée' : 'surveillance désactivée'), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: 'rgba(96,165,250,.13)',
      color: '#93c5fd'
    }
  }, surv.marches, " march\xE9(s) \xB7 ", surv.strategies, " strat\xE9gie(s) \xB7 toutes les ", surv.intervalleSec, " s"), surv.mode === 'generique' && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10
    }
  }, "mode g\xE9n\xE9rique"), Number.isInteger(surv.ciblesEvaluees) && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10
    }
  }, surv.ciblesEvaluees, " cible(s) \xE9valu\xE9e(s) au dernier cycle"))), err && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: '#f87171'
    }
  }, err), !err && !data && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5
    }
  }, "Chargement des \xE9valuations\u2026"), !err && data && statuts.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("strong", null, "Aucune \xE9valuation r\xE9cente."), surv?.raison ? ' ' + surv.raison : ''), statuts.length > 0 && table(statuts), historique.length > 0 && /*#__PURE__*/React.createElement("details", {
    style: {
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("summary", null, "Anciennes \xE9valuations (", historique.length, ")"), /*#__PURE__*/React.createElement("p", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, "Derniers verdicts conserv\xE9s pour r\xE9f\xE9rence. Ce ne sont ni des signaux actifs ni des positions ouvertes."), table(historique, true)));
}
function JournalSignauxPanel() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [filtre, setFiltre] = useState('tout');
  const px = p => p === null || p === undefined || !Number.isFinite(Number(p)) ? '—' : Number(p) >= 1000 ? Number(p).toFixed(2) : Number(p).toFixed(5);
  const charger = async () => {
    try {
      const r = await (await api('/journal-signaux?limite=150')).json();
      if (!r.success) throw new Error(r.error || 'lecture impossible');
      setData(r);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  };
  useEffect(() => {
    charger();
  }, []);
  const maj = async () => {
    setBusy(true);
    try {
      await api('/journal-signaux/maj', {
        method: 'POST'
      });
      await charger();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const st = data && data.stats;
  const libelle = {
    tp2: 'Objectif 2',
    tp1: 'Objectif 1',
    be: 'Retour entrée (BE)',
    sl: 'Stop touché',
    expire: 'Expiré',
    ouvert: 'En cours'
  };
  const teinte = {
    tp2: '#34d399',
    tp1: '#6ee7b7',
    be: '#fbbf24',
    sl: '#f87171',
    expire: '#94a3b8',
    ouvert: '#60a5fa'
  };
  const liste = (data && data.signaux ? data.signaux : []).filter(s => filtre === 'tout' ? true : filtre === 'clos' ? s.resultat !== 'ouvert' : s.resultat === 'ouvert');
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '14px 18px',
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-clipboard-check",
    style: {
      color: '#60a5fa'
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13.5,
      color: '#fff'
    }
  }, "Signaux suivis automatiquement"), st && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: 'rgba(96,165,250,.13)',
      color: '#93c5fd'
    }
  }, st.total, " enregistr\xE9(s)"), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: 'rgba(148,163,184,.12)',
      color: 'var(--muted)'
    }
  }, st.ouverts, " en cours"), st.tauxReussite !== null && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: st.tauxReussite >= 50 ? 'rgba(34,211,138,.14)' : 'rgba(245,158,11,.14)',
      color: st.tauxReussite >= 50 ? '#34d399' : '#fbbf24'
    }
  }, st.tauxReussite, " % de r\xE9ussite"), st.rTotal !== 0 && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    title: st.fraisMoyenR > 0 ? 'Frais déduits de chaque prise.' : 'Aucun frais configuré : total AVANT frais. Au-delà de ' + st.coutCritique + ' R de frais par prise, cet avantage disparaît.',
    style: {
      fontSize: 10,
      background: 'transparent',
      border: '1px solid rgba(148,163,184,.3)',
      color: st.rTotal >= 0 ? '#34d399' : '#f87171'
    }
  }, st.rTotal >= 0 ? '+' : '', st.rTotal, " R cumul\xE9s", st.fraisMoyenR > 0 ? '' : ' (brut)')), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Filtrer les signaux par r\xE9sultat",
    style: {
      width: 130,
      fontSize: 12
    },
    value: filtre,
    onChange: e => setFiltre(e.target.value)
  }, /*#__PURE__*/React.createElement("option", {
    value: "tout"
  }, "Tous"), /*#__PURE__*/React.createElement("option", {
    value: "clos"
  }, "Tranch\xE9s"), /*#__PURE__*/React.createElement("option", {
    value: "ouvert"
  }, "En cours")), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: maj,
    disabled: busy
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-rotate"
  }), " Actualiser")), err && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: '#fca5a5'
    }
  }, err), st && st.clos > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 14,
      flexWrap: 'wrap',
      fontSize: 12,
      color: 'var(--muted)',
      marginBottom: 10
    }
  }, ['tp2', 'tp1', 'be', 'sl', 'expire'].map(k => /*#__PURE__*/React.createElement("span", {
    key: k,
    style: {
      color: teinte[k]
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle",
    style: {
      fontSize: 7,
      marginRight: 5
    }
  }), libelle[k], " : ", st.parResultat[k] || 0))), liste.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Aucun signal enregistr\xE9 pour l'instant. Laisse le flux \xAB Direct \xBB tourner : chaque signal retenu est enregistr\xE9 avec ses niveaux, puis son issue est v\xE9rifi\xE9e automatiquement sur les bougies suivantes."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, liste.slice(0, 40).map(s => /*#__PURE__*/React.createElement("div", {
    key: s.cle,
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 9,
      flexWrap: 'wrap',
      padding: '6px 9px',
      borderRadius: 7,
      background: 'rgba(148,163,184,.04)',
      border: `1px solid ${s.resultat === 'ouvert' ? 'rgba(96,165,250,.22)' : 'rgba(148,163,184,.13)'}`
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 9,
      background: 'rgba(148,163,184,.12)',
      color: 'var(--muted)'
    }
  }, s.symbol, " ", s.timeframe), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 12,
      color: '#e2e8f0'
    }
  }, (s.strategie || s.nom || '').slice(0, 40)), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 9,
      background: 'rgba(148,163,184,.10)',
      color: s.source === 'strategie' ? '#93c5fd' : 'var(--muted)'
    },
    title: s.source === 'strategie' ? 'Signal produit par une stratégie déclarée' : 'Signal générique : motif ou structure, aucune stratégie déclarée'
  }, s.source === 'strategie' ? 'stratégie' : s.source === 'motif' ? 'motif' : s.source === 'structure' ? 'structure' : s.source || 'générique'), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 9,
      background: 'transparent',
      border: `1px solid ${s.sens === 'long' ? '#34d399' : '#f87171'}`,
      color: s.sens === 'long' ? '#34d399' : '#f87171'
    }
  }, s.sens === 'long' ? 'ACHAT' : 'VENTE'), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: teinte[s.resultat] || 'var(--muted)',
      fontWeight: 600
    }
  }, libelle[s.resultat] || s.resultat, Number.isFinite(s.r) ? ` · ${s.r >= 0 ? '+' : ''}${s.r} R` : ''), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)'
    }
  }, "entr\xE9e ", px(s.entree), " \xB7 stop ", px(s.stop), " \xB7 obj. ", (s.objectifs || []).map(px).join(' / ')), s.modele && Number.isFinite(s.modele.rAttendu) && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 9,
      background: s.modele.rAttendu > 0 ? 'rgba(34,211,138,.12)' : 'rgba(242,84,91,.12)',
      color: s.modele.rAttendu > 0 ? '#34d399' : '#f87171'
    },
    title: `R attendu au moment de l'émission (modèle v${s.modele.version})`
  }, "annonc\xE9 ", s.modele.rAttendu > 0 ? '+' : '', s.modele.rAttendu, " R", Number.isFinite(s.r) ? ` · réel ${s.r > 0 ? '+' : ''}${s.r} R` : ''), s.risque && Number.isFinite(s.risque.taille) && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 9,
      background: 'rgba(96,165,250,.12)',
      color: '#93c5fd'
    },
    title: `Taille calculée à l'émission : ${s.risque.risqueMontant} risqués (${s.risque.risquePct} % de ${s.risque.capital})`
  }, +Number(s.risque.taille).toPrecision(4), " unit\xE9(s) \xB7 ", s.risque.risqueMontant, " risqu\xE9s"), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)'
    }
  }, s.bougiesSuivies ? `${s.bougiesSuivies} bougie(s) suivie(s)` : '', s.atteintTP1 && s.resultat === 'ouvert' ? ' · TP1 déjà touché' : '')))), st && (st.combinaisons || []).length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--muted)',
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-crosshairs",
    style: {
      marginRight: 6
    }
  }), "O\xF9 \xE7a gagne vraiment \u2014 strat\xE9gie \xD7 march\xE9 \xD7 unit\xE9 de temps"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 4
    }
  }, (st.combinaisons || []).filter(c => c.fiable).slice(0, 10).map((c, i) => /*#__PURE__*/React.createElement("div", {
    key: 'c' + i,
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      fontSize: 11.5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 260px',
      color: '#e2e8f0'
    }
  }, (c.strategie || '').slice(0, 34), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, " \xB7 ", c.symbole, " ", c.timeframe)), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)',
      minWidth: 44,
      textAlign: 'right'
    }
  }, c.total, " tr."), /*#__PURE__*/React.createElement("span", {
    style: {
      color: (c.tauxReussite ?? 0) >= 50 ? '#34d399' : '#fbbf24',
      minWidth: 44,
      textAlign: 'right'
    }
  }, c.tauxReussite === null ? '—' : c.tauxReussite + ' %'), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)',
      minWidth: 56,
      textAlign: 'right'
    }
  }, c.rMoyen > 0 ? '+' : '', c.rMoyen, " R/tr."), /*#__PURE__*/React.createElement("span", {
    style: {
      color: (c.rTotal ?? 0) >= 0 ? '#34d399' : '#f87171',
      minWidth: 64,
      textAlign: 'right'
    }
  }, (c.rTotal ?? 0) >= 0 ? '+' : '', c.rTotal, " R")))), (() => {
    const faibles = (st.combinaisons || []).filter(c => !c.fiable).length;
    return faibles > 0 ? /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 10.5,
        color: 'var(--dim)',
        marginTop: 6
      }
    }, faibles, " autre(s) combinaison(s) masqu\xE9e(s) : moins de 10 trades tranch\xE9s, trop peu pour conclure quoi que ce soit.") : null;
  })()), data && (data.preuves || []).length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--muted)',
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-list-check",
    style: {
      marginRight: 6
    }
  }), "Pourquoi ce signal \u2014 conditions v\xE9rifi\xE9es, nomm\xE9es"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 8
    }
  }, (data.preuves || []).slice(0, 6).map((e, i) => {
    const teinte = e.statut === 'VALID' ? '#34d399' : e.statut === 'INVALID' ? '#f87171' : e.statut === 'NO_DATA' ? '#94a3b8' : '#fbbf24';
    const remplies = (e.preuves || []).filter(p => p.remplie).length;
    return /*#__PURE__*/React.createElement("div", {
      key: 'p' + i,
      style: {
        border: '1px solid var(--border)',
        borderRadius: 8,
        padding: '8px 10px'
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        fontSize: 11.5,
        flexWrap: 'wrap'
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#e2e8f0',
        fontWeight: 600
      }
    }, e.symbole, " ", e.timeframe), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)'
      }
    }, e.strategie_id, " v", e.version), /*#__PURE__*/React.createElement("span", {
      style: {
        color: teinte
      }
    }, e.statut), e.direction && /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)'
      }
    }, e.direction), /*#__PURE__*/React.createElement("span", {
      style: {
        flex: '1 1 auto'
      }
    }), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)'
      }
    }, remplies, "/", (e.preuves || []).length, " condition(s) remplie(s)")), /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'grid',
        gap: 2,
        marginTop: 6
      }
    }, (e.preuves || []).map((c, j) => /*#__PURE__*/React.createElement("div", {
      key: 'c' + j,
      style: {
        display: 'flex',
        gap: 7,
        alignItems: 'baseline',
        fontSize: 11
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        color: c.remplie ? '#34d399' : '#f87171',
        width: 12
      }
    }, c.remplie ? '✓' : '✗'), /*#__PURE__*/React.createElement("span", {
      style: {
        color: c.remplie ? '#cbd5e1' : '#94a3b8',
        flex: '1 1 auto'
      }
    }, c.condition, c.obligatoire && /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 9,
        color: '#fbbf24',
        marginLeft: 6
      }
    }, "obligatoire")), c.detail && /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: 'var(--dim)'
      }
    }, String(c.detail).slice(0, 60))))));
  }))), st && Object.keys(st.parStrategie || {}).length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--muted)',
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-chart-simple",
    style: {
      marginRight: 6
    }
  }), "R\xE9sultats par strat\xE9gie / concept"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 4
    }
  }, Object.entries(st.parStrategie).sort((a, b) => b[1].total - a[1].total).slice(0, 8).map(([nom, v]) => {
    const taux = v.gagnes + v.perdus ? Math.round(v.gagnes / (v.gagnes + v.perdus) * 100) : null;
    return /*#__PURE__*/React.createElement("div", {
      key: nom,
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontSize: 11.5
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        flex: '1 1 220px',
        color: '#e2e8f0'
      }
    }, nom.slice(0, 52)), /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#34d399'
      }
    }, v.gagnes, "\u2713"), /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#f87171'
      }
    }, v.perdus, "\u2717"), v.be > 0 && /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#fbbf24'
      }
    }, v.be, " BE"), /*#__PURE__*/React.createElement("span", {
      style: {
        color: (taux ?? 0) >= 50 ? '#34d399' : '#fbbf24',
        minWidth: 44,
        textAlign: 'right'
      }
    }, taux === null ? '—' : taux + ' %'), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)',
        minWidth: 56,
        textAlign: 'right'
      }
    }, v.r >= 0 ? '+' : '', v.r.toFixed(1), " R"));
  }))));
}

// ── Backtest ────────────────────────────────────────────────────────────
// Le moteur rejoué sur l'historique, avec le MÊME code que le direct. C'est la
// seule réponse honnête à « est-ce que ça gagne ? » : le journal ne dit que ce
// qui s'est passé depuis qu'on l'écoute.
function ResearchWorkbench() {
  const h = React.createElement;
  const [markets, setMarkets] = useState([]),
    [profiles, setProfiles] = useState([]);
  const [market, setMarket] = useState(''),
    [tf, setTf] = useState('1h'),
    [ids, setIds] = useState([]);
  const [source, setSource] = useState('provider'),
    [busy, setBusy] = useState(''),
    [loading, setLoading] = useState(true);
  const [error, setError] = useState(''),
    [context, setContext] = useState(null),
    [result, setResult] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [m, p] = await Promise.all([api('/market/symbols').then(r => lireJsonApi(r, 'Marchés')), api('/strategies/profiles').then(r => lireJsonApi(r, 'Stratégies'))]);
        if (!alive) return;
        const list = m.symbols || [],
          gold = list.find(x => x.provider === 'deriv' && /^frxXAUUSD$/i.test(x.symbol)) || list[0];
        setMarkets(list);
        setProfiles((p.profils || []).filter(x => x.executabilite === 'executable' && x.id));
        if (gold) setMarket(gold.provider + '|' + gold.symbol);
      } catch (e) {
        if (alive) setError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  const selected = markets.find(m => m.provider + '|' + m.symbol === market);
  const reset = () => {
    setContext(null);
    setResult(null);
    setError('');
  };
  const chooseMarket = v => {
    setMarket(v);
    setIds([]);
    reset();
  };
  const toggle = id => {
    setResult(null);
    setError('');
    setIds(old => old.includes(id) ? old.filter(x => x !== id) : old.length < 4 ? [...old, id] : old);
  };
  const run = async kind => {
    if (!selected || busy) return;
    setBusy(kind);
    setError('');
    if (kind === 'research') setResult(null);else setContext(null);
    try {
      if (kind === 'context') {
        const q = new URLSearchParams({
          symbol: selected.symbol,
          provider: selected.provider,
          tf
        });
        setContext(await lireJsonApi(await api('/market/context?' + q.toString()), 'Contexte marché'));
      } else {
        const archived = source === 'archive';
        const payload = {
          symbol: selected.symbol,
          provider: selected.provider,
          tf,
          strategyIds: ids,
          source,
          bougies: archived ? 2400 : 800,
          train: archived ? 1200 : 400,
          test: archived ? 400 : 200,
          pas: archived ? 10 : 5
        };
        setResult(await lireJsonApi(await api('/backtest/walk-forward', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(payload)
        }), 'Walk-forward'));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };
  const num = (n, d = 2) => Number.isFinite(n) ? n.toFixed(d) : '—';
  const date = t => Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '—';
  const stats = result?.outOfSample;
  return h('section', {
    className: 'panel research-workbench',
    'aria-label': 'Laboratoire de recherche'
  }, h('div', {
    className: 'research-head'
  }, h('div', null, h('div', {
    className: 'research-eyebrow'
  }, 'RECHERCHE QUANTITATIVE'), h('h2', null, 'Laboratoire de stratégies'), h('p', null, 'Comparer sans modifier le moteur live. Les résultats restent exploratoires.')), h('span', {
    className: 'research-state'
  }, 'OBSERVATION UNIQUEMENT')), h('div', {
    className: 'research-controls'
  }, h('label', null, 'Instrument', h('select', {
    className: 'fld',
    value: market,
    disabled: !!busy || loading,
    onChange: e => chooseMarket(e.target.value)
  }, h('option', {
    value: ''
  }, 'Choisir un marché'), markets.map(m => h('option', {
    key: m.provider + '|' + m.symbol,
    value: m.provider + '|' + m.symbol
  }, (m.label || m.symbol) + ' · ' + m.provider)))), h('label', null, 'Unité', h('select', {
    className: 'fld',
    value: tf,
    disabled: !!busy,
    onChange: e => {
      setTf(e.target.value);
      reset();
    }
  }, ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '1d'].map(t => h('option', {
    key: t,
    value: t
  }, t)))), h('label', null, 'Historique', h('select', {
    className: 'fld',
    value: source,
    disabled: !!busy,
    onChange: e => {
      setSource(e.target.value);
      setResult(null);
    }
  }, h('option', {
    value: 'provider'
  }, 'Fournisseur · 800'), h('option', {
    value: 'archive'
  }, 'Archive PostgreSQL · 2 400')))), h('div', {
    className: 'research-actions'
  }, h('button', {
    type: 'button',
    className: 'btn sm',
    disabled: !selected || !!busy,
    onClick: () => run('context')
  }, busy === 'context' ? 'Analyse…' : 'Vérifier le marché'), h('button', {
    type: 'button',
    className: 'btn sm',
    disabled: !selected || !ids.length || !!busy,
    onClick: () => run('research')
  }, busy === 'research' ? 'Simulation…' : 'Lancer walk-forward')), h('div', {
    className: 'research-strategies'
  }, h('strong', null, 'Stratégies · ' + ids.length + '/4'), loading ? h('p', null, 'Chargement…') : profiles.length ? profiles.map(p => h('label', {
    key: p.id,
    className: 'research-strategy'
  }, h('input', {
    type: 'checkbox',
    checked: ids.includes(p.id),
    disabled: !!busy || !ids.includes(p.id) && ids.length >= 4,
    onChange: () => toggle(p.id)
  }), h('span', null, p.titre || p.id, h('small', null, (p.marches || []).join(', ') || 'Marchés non déclarés')))) : h('p', null, 'Aucune stratégie exécutable.')), error && h('p', {
    role: 'alert',
    className: 'research-error'
  }, error), context && h('div', {
    className: 'research-result'
  }, h('h3', null, 'Diagnostic marché'), h('p', null, context.instrument?.libelle + ' · ' + (context.diagnostic?.regime || 'Régime inconnu') + ' · ' + (context.ok ? 'Données admissibles' : 'Analyse refusée')), h('p', null, 'Qualité : ' + num(context.quality?.score * 100, 0) + ' % · Calibration : non démontrée'), ...(context.refus || []).map((v, i) => h('p', {
    key: 'r' + i,
    className: 'research-error'
  }, v)), ...(context.diagnostic?.manquants || []).map((v, i) => h('p', {
    key: 'm' + i,
    className: 'research-muted'
  }, 'Non mesuré : ' + v))), result && h('div', {
    className: 'research-result'
  }, h('h3', null, 'Résultats hors échantillon'), h('div', {
    className: 'research-metrics'
  }, ...[['Trades nets', stats?.n], ['Espérance R', num(stats?.expectancyR)], ['Profit factor', num(stats?.profitFactor)], ['Drawdown R', num(stats?.maxDrawdownR)]].map(([label, v]) => h('div', {
    key: label
  }, h('small', null, label), h('strong', null, v ?? '—')))), h('p', {
    className: 'research-muted'
  }, result.data?.count + ' bougies · ' + date(result.data?.first) + ' → ' + date(result.data?.last)), h('div', {
    className: 'research-table-wrap'
  }, h('table', {
    className: 'research-table'
  }, h('thead', null, h('tr', null, ...['Période de validation', 'Candidat', 'Trades', 'Espérance R'].map(v => h('th', {
    key: v
  }, v)))), h('tbody', null, ...(result.folds || []).map((fold, i) => h('tr', {
    key: i
  }, h('td', null, date(fold.testFrom) + ' — ' + date(fold.testTo)), h('td', null, fold.selected?.id || fold.reason || 'Aucun'), h('td', null, fold.validation?.n ?? '—'), h('td', null, num(fold.validation?.expectancyR))))))), h('p', {
    className: 'research-muted'
  }, result.limite || 'Simulation historique sans preuve de rentabilité. Aucun ordre exécuté.')));
}
function EquityCurve({
  values
}) {
  const width = 760,
    height = 200,
    pad = 24;
  const min = Math.min(0, ...values),
    max = Math.max(0, ...values);
  const span = max - min || 1;
  const x = i => pad + i / (values.length - 1) * (width - 2 * pad),
    y = v => height - pad - (v - min) / span * (height - 2 * pad);
  const line = values.map((v, i) => [x(i), y(v)].join(',')).join(' ');
  const peak = values.reduce((a, v) => Math.max(a, v), 0);
  let high = 0,
    drawdown = 0;
  for (const v of values) {
    high = Math.max(high, v);
    drawdown = Math.max(drawdown, high - v);
  }
  return /*#__PURE__*/React.createElement("figure", {
    className: "pro-equity"
  }, /*#__PURE__*/React.createElement("figcaption", null, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("strong", null, "Performance cumul\xE9e"), /*#__PURE__*/React.createElement("small", null, "Simulation historique \xB7 unit\xE9 R, pas un solde r\xE9el")), /*#__PURE__*/React.createElement("b", null, values[values.length - 1].toFixed(2), " R")), /*#__PURE__*/React.createElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Courbe des r\xE9sultats cumul\xE9s du backtest"
  }, [0, .25, .5, .75, 1].map(v => /*#__PURE__*/React.createElement("line", {
    key: v,
    x1: pad,
    x2: width - pad,
    y1: pad + v * (height - 2 * pad),
    y2: pad + v * (height - 2 * pad),
    stroke: "var(--border)",
    strokeWidth: "1"
  })), /*#__PURE__*/React.createElement("line", {
    x1: pad,
    x2: width - pad,
    y1: y(0),
    y2: y(0),
    stroke: "var(--muted)",
    strokeDasharray: "5 5",
    strokeWidth: "1"
  }), /*#__PURE__*/React.createElement("polyline", {
    points: line,
    stroke: "var(--accent)",
    strokeWidth: "2.5",
    fill: "none",
    strokeLinejoin: "round",
    vectorEffect: "non-scaling-stroke"
  })), /*#__PURE__*/React.createElement("div", {
    className: "pro-equity-footer"
  }, /*#__PURE__*/React.createElement("span", null, "Minimum ", min.toFixed(2), " R"), /*#__PURE__*/React.createElement("span", null, "Pic ", peak.toFixed(2), " R"), /*#__PURE__*/React.createElement("span", null, "Repli max. ", drawdown.toFixed(2), " R")));
}
function BacktestPanel() {
  const [marches, setMarches] = useState([]);
  const [tf, setTf] = useState('5m');
  const [cles, setCles] = useState({
    symbol: 'frxXAUUSD',
    provider: 'deriv'
  });
  const [pas, setPas] = useState(2);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Un seul endroit qui décide si les chiffres affichés sont nets ou bruts.
  const fraisActifs = !!(res && res.fraisMoyenR > 0);
  useEffect(() => {
    (async () => {
      try {
        const d = await (await api('/market/symbols')).json();
        if (!d.success) return;
        const s = d.symbols || [];
        setMarches(s);
        const gold = s.find(x => x.provider === 'deriv' && /^frxXAUUSD$/i.test(x.symbol));
        if (gold) setCles({
          symbol: gold.symbol,
          provider: gold.provider
        });else setCles({
          symbol: '',
          provider: ''
        });
      } catch (e) {
        setErr('Catalogue des marchés indisponible');
      }
    })();
  }, []);
  const lancer = async () => {
    if (busy || !marches.some(m => m.provider === cles.provider && m.symbol === cles.symbol)) return;
    setBusy(true);
    setErr('');
    setRes(null);
    try {
      const q = `symbol=${encodeURIComponent(cles.symbol)}&tf=${tf}&provider=${encodeURIComponent(cles.provider)}&pas=${pas}&bougies=800&mode=auto`;
      const d = await lireJsonApi(await api('/backtest?' + q), 'Backtest');
      if (!d.success) throw new Error(d.error || 'backtest impossible');
      setRes(d);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const r2 = x => Number.isFinite(x) ? x.toFixed(2) : '—';
  const bloc = (titre, table) => {
    if (!table || !Object.keys(table).length) return null;
    return /*#__PURE__*/React.createElement("div", {
      style: {
        marginTop: 12
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 12,
        color: 'var(--muted)',
        marginBottom: 6
      }
    }, titre), /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'grid',
        gap: 3
      }
    }, Object.entries(table).sort((a, b) => b[1].total - a[1].total).slice(0, 8).map(([k, v]) => /*#__PURE__*/React.createElement("div", {
      key: k,
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontSize: 11.5
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        flex: '1 1 200px',
        color: '#e2e8f0'
      }
    }, String(k).slice(0, 46)), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--dim)',
        minWidth: 52
      }
    }, v.total, " prise(s)"), /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#34d399'
      }
    }, v.gagnes, "\u2713"), /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#f87171'
      }
    }, v.perdus, "\u2717"), /*#__PURE__*/React.createElement("span", {
      style: {
        color: '#fbbf24',
        minWidth: 30
      }
    }, v.be, "BE"), /*#__PURE__*/React.createElement("span", {
      style: {
        color: (v.tauxReussite ?? 0) >= 50 ? '#34d399' : '#fbbf24',
        minWidth: 48,
        textAlign: 'right'
      }
    }, v.tauxReussite === null ? '—' : v.tauxReussite + ' %'), /*#__PURE__*/React.createElement("span", {
      style: {
        color: v.r >= 0 ? '#34d399' : '#f87171',
        minWidth: 60,
        textAlign: 'right'
      }
    }, v.r >= 0 ? '+' : '', r2(v.r), " R")))));
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '14px 18px',
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-flask",
    style: {
      color: '#a78bfa'
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13.5,
      color: '#fff'
    }
  }, "Backtest \u2014 le moteur rejou\xE9 sur l'historique"), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: 'rgba(167,139,250,.14)',
      color: '#c4b5fd'
    }
  }, "co\xFBt IA : 0")), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 12px',
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Chaque bougie est jug\xE9e avec le pass\xE9 seulement, puis le signal est suivi jusqu'\xE0 son objectif, son invalidation ou son retour \xE0 l'entr\xE9e. M\xEAme code que le direct."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 9,
      alignItems: 'center',
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "March\xE9 du backtest",
    style: {
      width: 'auto',
      maxWidth: '100%',
      fontSize: 12
    },
    value: `${cles.provider}|${cles.symbol}`,
    disabled: busy,
    onChange: e => {
      const [provider, symbol] = e.target.value.split('|');
      setCles({
        provider,
        symbol
      });
      setRes(null);
      setErr('');
    }
  }, /*#__PURE__*/React.createElement("option", {
    value: "|"
  }, "Choisir un march\xE9"), marches.map(m => /*#__PURE__*/React.createElement("option", {
    key: `${m.provider}|${m.symbol}`,
    value: `${m.provider}|${m.symbol}`
  }, m.providerLabel ? `${m.providerLabel} · ` : '', m.label || m.symbol))), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Unit\xE9 de temps du backtest",
    style: {
      width: 90,
      fontSize: 12
    },
    value: tf,
    disabled: busy,
    onChange: e => {
      setTf(e.target.value);
      setRes(null);
    }
  }, ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '1d'].map(t => /*#__PURE__*/React.createElement("option", {
    key: t,
    value: t
  }, t))), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Pas d'\xE9valuation",
    style: {
      width: 150,
      fontSize: 12
    },
    value: pas,
    disabled: busy,
    onChange: e => {
      setPas(Number(e.target.value));
      setRes(null);
    }
  }, /*#__PURE__*/React.createElement("option", {
    value: 1
  }, "pas 1 (pr\xE9cis, lent)"), /*#__PURE__*/React.createElement("option", {
    value: 2
  }, "pas 2 (recommand\xE9)"), /*#__PURE__*/React.createElement("option", {
    value: 3
  }, "pas 3 (rapide)")), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    onClick: lancer,
    disabled: busy || !marches.some(m => m.provider === cles.provider && m.symbol === cles.symbol)
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-play"
  }), " Lancer le backtest"), res && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, res.bougies, " bougies \xB7 ", res.evaluations, " \xE9valuations \xB7 ", res.ignoresDoublons, " doublon(s) \xE9vit\xE9(s)", Number.isFinite(res.types) && ` · ${res.types} type(s) de configuration`, Number.isFinite(res.concentrationTop3) && ` · top 3 = ${res.concentrationTop3} % des prises`)), res && res.fiable === false && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 12,
      color: '#fbbf24',
      padding: '8px 10px',
      borderRadius: 8,
      background: 'rgba(245,158,11,.08)',
      border: '1px solid rgba(245,158,11,.25)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 7
    }
  }), /*#__PURE__*/React.createElement("b", null, "\xC9chantillon trop court pour conclure."), " ", res.bougies, " bougies", res.demandees ? ` (${res.demandees} demandées, le courtier en a rendu ${res.bougies})` : '', Number.isFinite(res.types) ? ` · ${res.types} type(s) de configuration` : '', " \u2014 les chiffres ci-dessous d\xE9crivent ces bougies, pas le march\xE9. Choisis une unit\xE9 de temps plus grande ou un historique plus long."), err && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 12.5,
      color: '#fca5a5'
    }
  }, err), res && res.indisponible && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, res.raison), res && !res.indisponible && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 22,
      flexWrap: 'wrap',
      marginTop: 14,
      fontSize: 13
    }
  }, /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, "Prises "), /*#__PURE__*/React.createElement("b", null, res.clos)), /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, "Objectifs "), /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#34d399'
    }
  }, res.gagnes)), /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, "Stops "), /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#f87171'
    }
  }, res.perdus)), /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, "BE "), /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#fbbf24'
    }
  }, res.be)), /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, "R\xE9ussite "), /*#__PURE__*/React.createElement("b", {
    style: {
      color: (res.tauxReussite ?? 0) >= 50 ? '#34d399' : '#fbbf24'
    }
  }, res.tauxReussite === null ? '—' : res.tauxReussite + ' %')), /*#__PURE__*/React.createElement("span", {
    title: fraisActifs ? 'Gain/perte moyen par prise, frais déduits.' : 'Gain/perte moyen par prise AVANT frais : aucun frais n’est configuré.'
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, fraisActifs ? 'Espérance nette ' : 'Espérance BRUTE '), /*#__PURE__*/React.createElement("b", {
    style: {
      color: res.esperance >= 0 ? '#34d399' : '#f87171'
    }
  }, res.esperance >= 0 ? '+' : '', r2(res.esperance), " R")), /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, fraisActifs ? 'Total ' : 'Total brut '), /*#__PURE__*/React.createElement("b", {
    style: {
      color: res.rTotal >= 0 ? '#34d399' : '#f87171'
    }
  }, res.rTotal >= 0 ? '+' : '', r2(res.rTotal), " R")), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, res.enCours, " encore en cours (exclues)")), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 9,
      fontSize: 12,
      lineHeight: 1.5,
      color: fraisActifs ? 'var(--muted)' : '#fbbf24'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${fraisActifs ? 'fa-receipt' : 'fa-triangle-exclamation'}`,
    style: {
      marginRight: 6
    }
  }), fraisActifs ? /*#__PURE__*/React.createElement(React.Fragment, null, "Frais appliqu\xE9s : ", /*#__PURE__*/React.createElement("b", null, r2(res.fraisMoyenR), " R"), " par prise. Les chiffres ci-dessus sont nets.") : /*#__PURE__*/React.createElement(React.Fragment, null, "Aucun frais n\u2019est configur\xE9 : les chiffres ci-dessus sont ", /*#__PURE__*/React.createElement("b", null, "BRUTS"), ". Cet avantage survit tant que le co\xFBt r\xE9el reste sous", ' ', /*#__PURE__*/React.createElement("b", null, r2(res.coutCritique), " R"), " par prise \u2014 au-del\xE0, il dispara\xEEt.")), res.instrument && res.instrument.synthetique && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8,
      fontSize: 11.5,
      padding: '8px 10px',
      borderRadius: 7,
      background: 'rgba(239,68,68,.08)',
      border: '1px solid rgba(239,68,68,.35)',
      color: '#fca5a5'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-dice",
    style: {
      marginRight: 7
    }
  }), /*#__PURE__*/React.createElement("b", null, "Instrument synth\xE9tique."), " ", res.instrument.avertissement), Number.isFinite(res.beTheorique) && res.beTheorique !== 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8,
      fontSize: 11.5,
      padding: '7px 10px',
      borderRadius: 7,
      background: 'rgba(148,163,184,.06)',
      border: '1px solid rgba(148,163,184,.2)',
      color: 'var(--dim)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-scale-unbalanced",
    style: {
      marginRight: 7
    }
  }), res.gestionPartielle ? /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("b", null, "Gestion partielle activ\xE9e."), " Un BE (objectif 1 touch\xE9 puis retour \xE0 l'entr\xE9e) est cr\xE9dit\xE9 de la moiti\xE9 du premier objectif : ", /*#__PURE__*/React.createElement("b", null, "+", r2(res.beSomme), " R"), " sur", ' ', res.be || 0, " trade(s). Sans cette hypoth\xE8se : ", /*#__PURE__*/React.createElement("b", null, r2(res.rTotalSansGestion), " R"), ".") : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("b", null, "Gestion partielle d\xE9sactiv\xE9e"), " \u2014 un BE vaut 0 R. Si on cr\xE9ditait la moiti\xE9 du premier objectif, le total passerait \xE0 ", /*#__PURE__*/React.createElement("b", null, r2(res.rTotal + res.beTheorique), " R"), ' ', "(soit +", r2(res.beTheorique), " R d'hypoth\xE8se). Ce n'est pas une mesure : aucune sortie partielle n'est simul\xE9e dans les frais.")), Array.isArray(res.courbeR) && res.courbeR.length > 1 && res.courbeR.every(Number.isFinite) && /*#__PURE__*/React.createElement(EquityCurve, {
    values: res.courbeR
  }), bloc('Par source', res.parSource), bloc('Par stratégie / concept', res.parStrategie), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 11,
      color: 'var(--dim)',
      lineHeight: 1.6
    }
  }, "Une prise = un signal retenu au moment de son \xE9mission. Les signaux encore ouverts \xE0 la fin de l'historique sont exclus du taux. Le taux ne compte que les objectifs atteints face aux stops : les BE et les expirations sont affich\xE9s \xE0 part.")));
}

// ── Actualités et calendrier économique ────────────────────────────────
// Le contexte extérieur du marché : ce qui se dit (dépêches) et ce qui tombe
// (annonces). Une annonce d'inflation décroche un stop en une bougie, et le
// graphique ne l'avait pas dit.
function NewsPage() {
  const [data, setData] = useState(null);
  const [marche, setMarche] = useState('tout');
  const [impact, setImpact] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Impact directionnel par dépêche (ACHAT / VENTE / NEUTRE), indexé par titre
  // normalisé. Vient du cache serveur : aucune dépêche n'est réanalysée.
  const [impacts, setImpacts] = useState({});
  const [busyImpact, setBusyImpact] = useState(false);
  const newsSeq = useRef(0);
  const [newsPair, setNewsPair] = useState('XAUUSD');
  const [newsPairs, setNewsPairs] = useState(['XAUUSD']);
  const [newsInfo, setNewsInfo] = useState('');
  const chargerImpactCache = async () => {
    try {
      const d = await (await api('/news/impact')).json();
      if (d.success && d.parArticle) setImpacts(d.parArticle);
    } catch (e) {/* sans cache, les badges restent absents — rien d'inventé */}
  };
  useEffect(() => {
    chargerImpactCache();
  }, []);
  useEffect(() => {
    let active = true;
    api('/instruments/actifs', {
      cache: 'no-store'
    }).then(r => r.ok ? r.json() : null).then(d => {
      if (active && Array.isArray(d?.instruments) && window.NewsBias) {
        const p = d.instruments.filter(x => x.actif !== false).map(x => window.NewsBias.pairParts(x.symbol).join('')).filter(Boolean);
        setNewsPairs([...new Set(['XAUUSD', ...p])]);
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const impactDe = a => window.NewsBias ? impacts[window.NewsBias.articleKey(a)] || null : null;
  const lireJsonSur = async res => {
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      throw new Error(`Réponse serveur invalide (HTTP ${res.status}) — réessayez dans un instant`);
    }
    const d = await res.json();
    if (!res.ok) throw new Error(d && d.error || `Erreur HTTP ${res.status}`);
    return d;
  };
  const interpreterImpact = async article => {
    const paireAnalysee = newsPair;
    const liste = (article ? [article] : lotPourPaire).map(a => ({
      titre: a.titre,
      source: a.source,
      sourceId: a.sourceId,
      date: a.date
    }));
    if (!liste.length) return;
    setBusyImpact(true);
    setErr('');
    setNewsInfo('');
    try {
      const res = await api('/news/impact', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          articles: liste
        })
      });
      const d = await lireJsonSur(res);
      if (!d.success) throw new Error(d.error || 'interprétation impossible');
      if (d.parArticle) setImpacts(d.parArticle);
      setNewsInfo(paireAnalysee + ' · ' + d.analyses + ' dépêche(s) analysée(s) · ' + d.nonVerifiees + ' non vérifiée(s). Une dépêche analysée ne donne pas forcément un biais pour la paire.');
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusyImpact(false);
    }
  };
  const charger = async (force = false) => {
    const seq = ++newsSeq.current;
    setBusy(true);
    setErr('');
    try {
      const q = `?marche=${marche}&impact=${impact}${force ? '&force=1' : ''}`;
      const res = await api('/news/panorama' + q);
      const d = await lireJsonSur(res);
      if (!d.success) throw new Error(d.error || 'flux indisponible');
      if (seq === newsSeq.current) setData(d);
    } catch (e) {
      if (seq === newsSeq.current) setErr(e.message);
    } finally {
      if (seq === newsSeq.current) setBusy(false);
    }
  };
  useEffect(() => {
    setData(null);
    charger();
    return () => {
      newsSeq.current++;
    };
  }, [marche, impact]);
  const ilYA = ts => {
    if (!Number.isFinite(ts)) return '';
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return "à l'instant";
    if (m < 60) return `il y a ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return `il y a ${h} h`;
    return `il y a ${Math.round(h / 24)} j`;
  };
  const heure = ts => Number.isFinite(ts) ? new Date(ts).toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit'
  }) : '—';
  const jourLisible = j => {
    const d = new Date(j + 'T12:00:00');
    const dateKin = t => new Date(t + 3600000).toISOString().slice(0, 10);
    const auj = dateKin(Date.now());
    if (j === auj) return "Aujourd'hui";
    const demain = dateKin(Date.now() + 86400000);
    if (j === demain) return 'Demain';
    return d.toLocaleDateString('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'short'
    });
  };
  const teinteImpact = n => n === 3 ? 'var(--bad)' : n === 2 ? 'var(--warn)' : 'var(--muted)';
  const articles = data && data.articles || [];
  const lotPourPaire = window.NewsBias?.lotPourPaire(articles, newsPair, impactDe) || [];
  const jours = data && data.calendrier || [];
  const prochaines = data && data.prochaines24h || [];
  const elevees = prochaines.filter(e => e.impactNiveau >= 3);
  return /*#__PURE__*/React.createElement("div", {
    className: "workspace-page news-workspace"
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '14px 18px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-newspaper",
    style: {
      color: 'var(--info)'
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13.5,
      color: 'var(--txt)'
    }
  }, "Actualit\xE9s et calendrier \xE9conomique"), /*#__PURE__*/React.createElement("span", {
    className: "badge"
  }, "Heure locale"), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: 'rgba(52,211,153,.14)',
      color: 'var(--ok)'
    },
    title: "Flux RSS publics et calendrier ForexFactory : aucune cl\xE9, aucun abonnement."
  }, "sources gratuites"), data && data.etat && data.etat.fluxAt && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, "d\xE9p\xEAches ", ilYA(data.etat.fluxAt)), data && data.etat && data.etat.degrade && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: 'rgba(245,158,11,.14)',
      color: 'var(--warn)'
    }
  }, "flux partiel \u2014 dernier \xE9tat conserv\xE9"), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("label", null, "Biais sur ", /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Paire pour le biais des nouvelles",
    value: newsPair,
    onChange: ev => setNewsPair(ev.target.value)
  }, newsPairs.map(pair => /*#__PURE__*/React.createElement("option", {
    key: pair,
    value: pair
  }, pair)))), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => interpreterImpact(),
    disabled: busyImpact || !lotPourPaire.length,
    title: "Analyse jusqu\u2019\xE0 six d\xE9p\xEAches mentionnant la paire ou l\u2019un de ses actifs. Le biais n\u2019est ni un signal confirm\xE9 ni un ordre."
  }, busyImpact ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-wand-magic-sparkles"
  }), busyImpact ? 'Interprétation…' : `Analyser pour ${newsPair} (${lotPourPaire.length})`), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => charger(true),
    disabled: busy
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement("i", {
    className: "fas fa-rotate"
  }), " Actualiser")), prochaines.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 11,
      padding: '9px 12px',
      borderRadius: 9,
      background: elevees.length ? 'rgba(248,113,113,.08)' : 'rgba(148,163,184,.06)',
      border: `1px solid ${elevees.length ? 'rgba(248,113,113,.35)' : 'rgba(148,163,184,.16)'}`
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: elevees.length ? 'var(--bad)' : 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 7
    }
  }), /*#__PURE__*/React.createElement("b", null, "Dans les 24 h :"), " ", prochaines.length, " annonce(s)", elevees.length > 0 && /*#__PURE__*/React.createElement(React.Fragment, null, " dont ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: 'var(--bad)'
    }
  }, elevees.length, " \xE0 impact \xE9lev\xE9"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 12,
      flexWrap: 'wrap',
      marginTop: 5,
      fontSize: 11.5
    }
  }, prochaines.slice(0, 5).map((e, i) => /*#__PURE__*/React.createElement("span", {
    key: i,
    style: {
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: teinteImpact(e.impactNiveau)
    }
  }, "\u25CF"), ' ', heure(e.date), " \xB7 ", e.devise || e.pays || '—', " \xB7 ", e.titre.slice(0, 44))))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      flexWrap: 'wrap',
      marginTop: 11
    }
  }, [['tout', 'Tout'], ['crypto', 'Crypto'], ['forex', 'Forex'], ['macro', 'Macro']].map(([id, label]) => /*#__PURE__*/React.createElement("button", {
    key: id,
    className: "btn ghost sm",
    "aria-pressed": marche === id,
    onClick: () => setMarche(id),
    style: {
      borderColor: marche === id ? 'rgba(96,165,250,.55)' : undefined,
      color: marche === id ? 'var(--info)' : undefined
    }
  }, label)), /*#__PURE__*/React.createElement("span", {
    style: {
      width: 1,
      background: 'rgba(148,163,184,.2)',
      margin: '0 4px'
    }
  }), [[0, 'Tout impact'], [2, 'Moyen et +'], [3, 'Élevé']].map(([n, label]) => /*#__PURE__*/React.createElement("button", {
    key: n,
    className: "btn ghost sm",
    "aria-pressed": impact === n,
    onClick: () => setImpact(n),
    style: {
      borderColor: impact === n ? 'rgba(245,158,11,.55)' : undefined,
      color: impact === n ? 'var(--warn)' : undefined
    }
  }, label))), data && !lotPourPaire.length && !busyImpact && /*#__PURE__*/React.createElement("p", null, "Aucune nouvelle d\xE9p\xEAche li\xE9e \xE0 ", newsPair, " dans ce filtre. Le fil complet reste visible."), newsInfo && /*#__PURE__*/React.createElement("p", {
    role: "status"
  }, newsInfo), err && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 12.5,
      color: 'var(--bad)'
    }
  }, err)), /*#__PURE__*/React.createElement("div", {
    className: "workspace-peer-grid news-columns"
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '14px 18px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-rss",
    style: {
      color: '#f59e0b'
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13,
      color: 'var(--txt)'
    }
  }, "D\xE9p\xEAches (", articles.length, ")")), articles.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Aucune d\xE9p\xEAche pour ce filtre. Les flux publics r\xE9pondent parfois lentement : r\xE9essaie dans un instant."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 7,
      maxHeight: 620,
      overflowY: 'auto'
    }
  }, articles.map((a, i) => {
    const im = impactDe(a),
      bias = window.NewsBias?.projection(im, newsPair);
    return /*#__PURE__*/React.createElement("article", {
      key: window.NewsBias?.articleKey(a) || i,
      style: {
        padding: '9px 10px',
        border: '1px solid var(--border)',
        borderRadius: 8
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        alignItems: 'center'
      }
    }, /*#__PURE__*/React.createElement("span", {
      className: "badge"
    }, a.source), /*#__PURE__*/React.createElement("small", null, ilYA(a.date)), im ? /*#__PURE__*/React.createElement("span", {
      className: "badge"
    }, newsPair, " : ", bias?.sens || bias?.etat || 'Non vérifié') : /*#__PURE__*/React.createElement("span", {
      className: "badge"
    }, "Non v\xE9rifi\xE9")), /*#__PURE__*/React.createElement("a", {
      href: a.lien,
      target: "_blank",
      rel: "noopener noreferrer"
    }, a.titre), im ? /*#__PURE__*/React.createElement("details", null, /*#__PURE__*/React.createElement("summary", null, "Preuves, biais par actif et limites"), /*#__PURE__*/React.createElement("p", null, /*#__PURE__*/React.createElement("b", null, "Fait rapport\xE9 :"), " ", im.faits), /*#__PURE__*/React.createElement("blockquote", null, im.preuve), /*#__PURE__*/React.createElement("p", null, /*#__PURE__*/React.createElement("b", null, "Canal :"), " ", String(im.canal || 'Non renseigné').replaceAll('_', ' '), " \xB7 ", /*#__PURE__*/React.createElement("b", null, "Horizon :"), " ", String(im.horizon || 'Non renseigné').replaceAll('_', ' ')), /*#__PURE__*/React.createElement("ul", null, (Array.isArray(im.expositions) ? im.expositions : []).map(x => /*#__PURE__*/React.createElement("li", {
      key: x.actif
    }, /*#__PURE__*/React.createElement("b", null, x.actif, " \xB7 ", x.sens, " :"), " ", x.raison))), /*#__PURE__*/React.createElement("p", null, /*#__PURE__*/React.createElement("b", null, "\xC0 invalider si :"), " ", im.limites), /*#__PURE__*/React.createElement("small", null, "Lecture IA de la source, sans validation technique du prix. Aucun ordre.")) : /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("button", {
      type: "button",
      className: "btn ghost sm",
      disabled: busyImpact,
      onClick: () => interpreterImpact(a)
    }, "Analyser cette d\xE9p\xEAche")));
  }))), /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '14px 18px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-calendar-day",
    style: {
      color: 'var(--purple-readable)'
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13,
      color: 'var(--txt)'
    }
  }, "Calendrier \xE9conomique"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 10.5,
      color: 'var(--dim)'
    }
  }, "heures locales")), jours.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Aucun \xE9v\xE9nement affich\xE9. Si la source est indisponible, ce vide ne confirme pas l\u2019absence d\u2019annonces.", data && data.etat && data.etat.erreurs && data.etat.erreurs.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 6,
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, "d\xE9tail : ", data.etat.erreurs.join(' · '))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 12,
      maxHeight: 620,
      overflowY: 'auto'
    }
  }, jours.map(j => /*#__PURE__*/React.createElement("div", {
    key: j.jour
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)',
      textTransform: 'capitalize',
      marginBottom: 5
    }
  }, jourLisible(j.jour)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 4
    }
  }, j.evenements.map((e, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
      fontSize: 11.5,
      padding: '4px 7px',
      borderRadius: 6,
      background: e.impactNiveau >= 3 ? 'rgba(248,113,113,.06)' : 'transparent'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)',
      minWidth: 42
    }
  }, heure(e.date)), /*#__PURE__*/React.createElement("span", {
    style: {
      color: teinteImpact(e.impactNiveau),
      minWidth: 8
    }
  }, "\u25CF"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)',
      minWidth: 34
    }
  }, e.devise || e.pays || '—'), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 140px',
      color: 'var(--txt)'
    }
  }, e.titre), e.reel && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--ok)'
    }
  }, "r\xE9el ", e.reel), !e.reel && e.prevision && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, "pr\xE9v. ", e.prevision), e.precedent && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, "pr\xE9c. ", e.precedent))))))))));
}
function Journal({
  prefill,
  onPrefillUsed,
  strategies = []
}) {
  const [trades, setTrades] = useState([]);
  const [vueJournal, setVueJournal] = useState('registre');
  const [newTradeOpen, setNewTradeOpen] = useState(false);
  const ongletsJournal = [['registre', 'Journal manuel'], ['signaux', 'Signaux du moteur'], ['backtest', 'Backtests']];
  const navigationJournal = () => /*#__PURE__*/React.createElement(WorkspaceTabs, {
    label: "Registres du journal",
    value: vueJournal,
    onChange: setVueJournal,
    items: ongletsJournal
  });
  const vueRecherche = () => React.createElement(React.Fragment, null, navigationJournal(), vueJournal === 'signaux' ? React.createElement(React.Fragment, null, React.createElement(StatutDirectPanel), React.createElement(JournalSignauxPanel)) : React.createElement(React.Fragment, null, React.createElement(ResearchWorkbench), React.createElement(BacktestPanel)));
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    pair: '',
    direction: 'BUY',
    entry: '',
    sl: '',
    tp: '',
    size: '',
    notes: ''
  });
  const [closing, setClosing] = useState({});
  const [picked, setPicked] = useState([]); // stratégies liées au trade
  const [originId, setOriginId] = useState(null); // analyse d'origine
  const [filter, setFilter] = useState({
    q: '',
    result: 'all'
  });
  // Contexte de marché attaché au trade : d'où vient le prix, sur quelle unité
  // de temps, et quel signal était en cours. Sans ça, les statistiques ne
  // peuvent pas dire sur QUEL marché on gagne.
  const [market, setMarket] = useState({
    timeframe: '',
    provider: '',
    providerLabel: '',
    signalStatus: '',
    signalStrength: null
  });

  // Une seule façon de dessiner une ligne de statistique : barre de réussite,
  // compte et PnL. Évite que chaque tableau réinvente la sienne.
  const StatRow = ({
    s
  }) => /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 12,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 220px',
      fontSize: 13,
      color: 'var(--txt)'
    }
  }, s.label), /*#__PURE__*/React.createElement("span", {
    style: {
      width: 160,
      height: 8,
      background: 'rgba(148,163,184,.18)',
      borderRadius: 99,
      overflow: 'hidden'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      display: 'block',
      height: '100%',
      width: `${s.winRate || 0}%`,
      background: (s.winRate || 0) >= 50 ? '#10b981' : '#f59e0b'
    }
  })), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)',
      minWidth: 150,
      textAlign: 'right'
    }
  }, s.wins, "/", s.trades, " \xB7 ", s.winRate === null ? '—' : s.winRate + ' %', s.pnl ? /*#__PURE__*/React.createElement(React.Fragment, null, " \xB7 PnL ", n6(s.pnl)) : null));

  // Report d'un plan vers le journal (bouton « Enregistrer ce trade » / « ce signal »)
  useEffect(() => {
    if (!prefill) return;
    setVueJournal('registre');
    setNewTradeOpen(true);
    setForm(f => ({
      ...f,
      pair: prefill.pair || f.pair,
      direction: prefill.direction || f.direction,
      entry: prefill.entry !== undefined && prefill.entry !== null ? String(prefill.entry) : f.entry,
      sl: prefill.sl !== undefined && prefill.sl !== null ? String(prefill.sl) : f.sl,
      tp: prefill.tp !== undefined && prefill.tp !== null ? String(prefill.tp) : f.tp,
      notes: prefill.notes || f.notes
    }));
    setMarket({
      timeframe: prefill.timeframe || '',
      provider: prefill.provider || '',
      providerLabel: prefill.providerLabel || '',
      signalStatus: prefill.signalStatus || '',
      signalStrength: prefill.signalStrength !== undefined ? prefill.signalStrength : null
    });
    setPicked(prefill.strategyIds || []);
    setOriginId(prefill.originAnalysisId || null);
    setFilter({
      q: '',
      result: 'all'
    });
    setErr('');
    if (onPrefillUsed) onPrefillUsed();
  }, [prefill]);
  const load = async () => {
    try {
      const r = await api('/trades');
      const d = await r.json();
      if (!r.ok || d.success === false || !Array.isArray(d.trades)) throw new Error(d.error || 'Chargement impossible');
      setTrades(d.trades || []);
      setStats(d.stats || null);
      setErr('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, []);
  const create = async e => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await api('/trades', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ...form,
          strategyIds: picked,
          originAnalysisId: originId,
          timeframe: market.timeframe,
          provider: market.provider,
          providerLabel: market.providerLabel,
          signalStatus: market.signalStatus,
          signalStrength: market.signalStrength
        })
      });
      const d = await r.json();
      if (!r.ok || d.success !== true) throw new Error(d.error || 'Création refusée');
      setForm({
        pair: '',
        direction: 'BUY',
        entry: '',
        sl: '',
        tp: '',
        size: '',
        notes: ''
      });
      setPicked([]);
      setOriginId(null);
      setMarket({
        timeframe: '',
        provider: '',
        providerLabel: '',
        signalStatus: '',
        signalStrength: null
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const doClose = async id => {
    const c = closing[id] || {};
    if (c.exit === undefined || c.exit === '') {
      setErr('Renseigne le prix de sortie pour clôturer');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const payload = {
        action: 'close',
        exit: c.exit
      };
      if (c.pnl !== undefined && c.pnl !== '') payload.pnl = c.pnl;
      const r = await api(`/trades/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      const d = await r.json();
      if (!r.ok || d.success !== true) throw new Error(d.error || 'Clôture refusée');
      setClosing(s => {
        const n = {
          ...s
        };
        delete n[id];
        return n;
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const del = async id => {
    if (busy || !window.confirm('Supprimer cette entrée du journal ?')) return;
    setBusy(true);
    setErr('');
    try {
      await lireJsonApi(await api('/trades/' + encodeURIComponent(id), {
        method: 'DELETE'
      }), 'Suppression');
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const validNum = v => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));
  const n2 = v => validNum(v) ? Number(v).toFixed(2) : '—';
  const n6 = v => validNum(v) ? Number(v).toFixed(Number(v) % 1 === 0 ? 0 : 4) : '—';

  // Filtre local : recherche par paire/notes + résultat
  const matches = t => {
    const q = filter.q.trim().toLowerCase();
    if (q && !`${t.pair} ${t.notes || ''} ${t.provider || ''} ${t.timeframe || ''} ${(t.strategyIds || []).join(' ')}`.toLowerCase().includes(q)) return false;
    if (filter.result === 'all') return true;
    if (filter.result === 'open') return t.status === 'open';
    return t.status === 'closed' && t.result === filter.result;
  };
  const open = trades.filter(t => t.status === 'open' && matches(t));
  const closed = trades.filter(t => t.status === 'closed' && matches(t));
  const filtered = filter.q.trim() !== '' || filter.result !== 'all';
  const stratTitle = id => (strategies.find(s => s.id === id) || {}).title || id;
  if (vueJournal !== 'registre') return vueRecherche();
  if (loading) return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 22
    }
  }, /*#__PURE__*/React.createElement(Skeleton, {
    h: 120
  }));
  return /*#__PURE__*/React.createElement(React.Fragment, null, navigationJournal(), /*#__PURE__*/React.createElement("div", {
    className: "stat-grid",
    style: {
      marginBottom: 18
    }
  }, /*#__PURE__*/React.createElement(StatTile, {
    icon: "fa-receipt",
    label: "Trades enregistr\xE9s",
    value: stats?.total ?? '—',
    color: "#60a5fa",
    delay: 0
  }), /*#__PURE__*/React.createElement(StatTile, {
    icon: "fa-bullseye",
    label: "Taux de r\xE9ussite",
    value: stats?.winRate ?? '—',
    decimals: 1,
    suffix: " %",
    color: "#34d399",
    delay: 70
  }), /*#__PURE__*/React.createElement(StatTile, {
    icon: "fa-scale-balanced",
    label: "PnL d\xE9clar\xE9",
    value: stats?.pnlTotal ?? '—',
    decimals: 2,
    color: "#f59e0b",
    delay: 140
  }), /*#__PURE__*/React.createElement(StatTile, {
    icon: "fa-wave-square",
    label: "RR moyen",
    value: stats?.rrAvg ?? '—',
    decimals: 2,
    color: "var(--accent2)",
    delay: 210
  })), stats && (stats.wins > 0 || stats.losses > 0) && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '14px 18px',
      marginBottom: 16,
      display: 'flex',
      flexWrap: 'wrap',
      gap: 18,
      alignItems: 'center',
      fontSize: 13
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#34d399'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-check",
    style: {
      marginRight: 6
    }
  }), stats.wins, " gain(s)"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#ef4444'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-xmark",
    style: {
      marginRight: 6
    }
  }), stats.losses, " perte(s)"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-equals",
    style: {
      marginRight: 6
    }
  }), stats.breakeven, " neutre(s)"), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-layer-group",
    style: {
      marginRight: 6
    }
  }), stats.open, " en cours"), stats.streak && /*#__PURE__*/React.createElement("span", {
    style: {
      color: stats.streak.type === 'win' ? '#34d399' : '#ef4444'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-fire",
    style: {
      marginRight: 6
    }
  }), "s\xE9rie : ", stats.streak.count, " ", stats.streak.type === 'win' ? 'gain(s)' : 'perte(s)')), /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '12px 14px',
      marginBottom: 16,
      display: 'flex',
      gap: 10,
      alignItems: 'center',
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-filter",
    style: {
      color: 'var(--muted)'
    }
  }), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      flex: '1 1 190px',
      minWidth: 150
    },
    placeholder: "Filtrer par paire ou note\u2026",
    value: filter.q,
    onChange: e => setFilter({
      ...filter,
      q: e.target.value
    })
  }), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Filtrer les trades par r\xE9sultat",
    style: {
      width: 150
    },
    value: filter.result,
    onChange: e => setFilter({
      ...filter,
      result: e.target.value
    })
  }, /*#__PURE__*/React.createElement("option", {
    value: "all"
  }, "Tous"), /*#__PURE__*/React.createElement("option", {
    value: "open"
  }, "En cours"), /*#__PURE__*/React.createElement("option", {
    value: "win"
  }, "Gains"), /*#__PURE__*/React.createElement("option", {
    value: "loss"
  }, "Pertes"), /*#__PURE__*/React.createElement("option", {
    value: "breakeven"
  }, "Neutres")), filtered && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, open.length + closed.length, " / ", trades.length), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("a", {
    className: "btn ghost sm",
    href: "/api/trades/export?format=csv",
    download: true,
    title: "T\xE9l\xE9charger le journal complet en CSV (Excel)"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-file-csv"
  }), "CSV"), /*#__PURE__*/React.createElement("a", {
    className: "btn ghost sm",
    href: "/api/trades/export?format=json",
    download: true,
    title: "T\xE9l\xE9charger le journal complet en JSON"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-file-code"
  }), "JSON")), err && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '12px 16px',
      marginBottom: 16,
      borderColor: 'rgba(239,68,68,.45)',
      color: '#fca5a5',
      fontSize: 13
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 8
    }
  }), err), /*#__PURE__*/React.createElement("details", {
    className: "panel workspace-journal-create",
    style: {
      padding: 20,
      marginBottom: 16
    },
    open: newTradeOpen,
    onToggle: e => setNewTradeOpen(e.currentTarget.open)
  }, /*#__PURE__*/React.createElement("summary", null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plus",
    "aria-hidden": "true"
  }), " Nouveau trade"), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 14px',
      color: 'var(--muted)',
      fontSize: 12.5
    }
  }, "Saisie manuelle ou simulation locale. Aucun ordre n\u2019est envoy\xE9 au courtier."), /*#__PURE__*/React.createElement("form", {
    onSubmit: create,
    style: {
      display: 'grid',
      gap: 12,
      gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))'
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5,
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Paire", /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: form.pair,
    placeholder: "XAUUSD",
    onChange: e => setForm({
      ...form,
      pair: e.target.value.toUpperCase()
    })
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5,
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Sens", /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Direction du trade",
    value: form.direction,
    onChange: e => setForm({
      ...form,
      direction: e.target.value
    })
  }, /*#__PURE__*/React.createElement("option", {
    value: "BUY"
  }, "BUY"), /*#__PURE__*/React.createElement("option", {
    value: "SELL"
  }, "SELL"))), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5,
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Entr\xE9e", /*#__PURE__*/React.createElement("input", {
    className: "fld",
    inputMode: "decimal",
    value: form.entry,
    placeholder: "4700",
    onChange: e => setForm({
      ...form,
      entry: e.target.value
    })
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5,
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Stop loss", /*#__PURE__*/React.createElement("input", {
    className: "fld",
    inputMode: "decimal",
    value: form.sl,
    placeholder: "4690",
    onChange: e => setForm({
      ...form,
      sl: e.target.value
    })
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5,
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Take profit", /*#__PURE__*/React.createElement("input", {
    className: "fld",
    inputMode: "decimal",
    value: form.tp,
    placeholder: "4720",
    onChange: e => setForm({
      ...form,
      tp: e.target.value
    })
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5,
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Taille", /*#__PURE__*/React.createElement("input", {
    className: "fld",
    inputMode: "decimal",
    value: form.size,
    placeholder: "0.5",
    onChange: e => setForm({
      ...form,
      size: e.target.value
    })
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'flex-end'
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn",
    type: "submit",
    disabled: busy,
    style: {
      width: '100%'
    }
  }, busy ? /*#__PURE__*/React.createElement(Spinner, null) : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plus"
  }), "Enregistrer")))), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5,
      fontSize: 12,
      color: 'var(--muted)',
      marginTop: 12
    }
  }, "Notes", /*#__PURE__*/React.createElement("textarea", {
    className: "fld",
    rows: "2",
    value: form.notes,
    placeholder: "Contexte, raison du trade\u2026",
    onChange: e => setForm({
      ...form,
      notes: e.target.value
    })
  })), strategies.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Strat\xE9gies appliqu\xE9es", /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, " \u2014 alimente \xAB R\xE9ussite par strat\xE9gie \xBB")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 7,
      maxHeight: 118,
      overflowY: 'auto'
    }
  }, strategies.map(s => {
    const on = picked.includes(s.id);
    return /*#__PURE__*/React.createElement("button", {
      key: s.id,
      type: "button",
      className: "tag",
      onClick: () => setPicked(p => on ? p.filter(x => x !== s.id) : [...p, s.id]),
      style: on ? {
        background: 'rgba(37,99,235,.24)',
        borderColor: 'rgba(37,99,235,.65)',
        color: 'var(--txt)'
      } : {
        cursor: 'pointer'
      },
      title: s.title + (s.type ? ` (${s.type})` : '')
    }, on && /*#__PURE__*/React.createElement("i", {
      className: "fas fa-check",
      style: {
        marginRight: 5
      }
    }), String(s.title || '').slice(0, 38));
  })), originId && /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '8px 0 0',
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-link",
    style: {
      marginRight: 6
    }
  }), "Li\xE9 \xE0 l'analyse d'origine")), (() => {
    const e0 = parseFloat(String(form.entry).replace(',', '.'));
    const s0 = parseFloat(String(form.sl).replace(',', '.'));
    const t0 = parseFloat(String(form.tp).replace(',', '.'));
    if (!isFinite(e0) || !isFinite(s0)) return null;
    const risk = Math.abs(e0 - s0);
    const rr = isFinite(t0) && risk > 0 ? Math.abs(t0 - e0) / risk : null;
    return /*#__PURE__*/React.createElement("p", {
      style: {
        margin: '12px 0 0',
        fontSize: 12.5,
        color: 'var(--muted)'
      }
    }, "Risque par unit\xE9 : ", /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--txt)'
      }
    }, risk.toFixed(4)), rr !== null && /*#__PURE__*/React.createElement(React.Fragment, null, " \xB7 Ratio pr\xE9vu : ", /*#__PURE__*/React.createElement("b", {
      style: {
        color: 'var(--txt)'
      }
    }, rr.toFixed(2), "R")));
  })()), open.length > 0 && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20,
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 14px',
      fontSize: 15
    }
  }, "Positions en cours ", /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      marginLeft: 8
    }
  }, open.length)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 10
    }
  }, open.map(t => /*#__PURE__*/React.createElement("div", {
    key: t.id,
    className: "card",
    style: {
      padding: '12px 14px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: 10,
      alignItems: 'center',
      justifyContent: 'space-between'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      color: 'var(--txt)'
    }
  }, t.pair), (t.timeframe || t.provider) && /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(96,165,250,.1)',
      color: '#93c5fd'
    },
    title: `Marché d'origine : ${t.pair}${t.timeframe ? ' en ' + t.timeframe : ''}${t.providerLabel ? ' · ' + t.providerLabel : ''}`
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-crosshairs"
  }), [t.timeframe, t.provider].filter(Boolean).join(' · ')), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: t.direction === 'BUY' ? 'rgba(16,185,129,.13)' : 'rgba(239,68,68,.13)',
      color: t.direction === 'BUY' ? '#34d399' : '#f87171'
    }
  }, t.direction), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "entr\xE9e ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: 'var(--txt)'
    }
  }, n6(t.entry)), t.sl !== null && /*#__PURE__*/React.createElement(React.Fragment, null, " \xB7 SL ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: 'var(--txt)'
    }
  }, n6(t.sl))), t.tp !== null && /*#__PURE__*/React.createElement(React.Fragment, null, " \xB7 TP ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: 'var(--txt)'
    }
  }, n6(t.tp))), t.plannedRR !== null && /*#__PURE__*/React.createElement(React.Fragment, null, " \xB7 ", t.plannedRR, "R pr\xE9vu"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      alignItems: 'center',
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      width: 96
    },
    inputMode: "decimal",
    placeholder: "Sortie",
    value: (closing[t.id] || {}).exit || '',
    onChange: e => setClosing(s => ({
      ...s,
      [t.id]: {
        ...(s[t.id] || {}),
        exit: e.target.value
      }
    }))
  }), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      width: 96
    },
    inputMode: "decimal",
    placeholder: "PnL (opt.)",
    value: (closing[t.id] || {}).pnl || '',
    onChange: e => setClosing(s => ({
      ...s,
      [t.id]: {
        ...(s[t.id] || {}),
        pnl: e.target.value
      }
    }))
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    onClick: () => doClose(t.id),
    disabled: busy
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-flag-checkered"
  }), "Cl\xF4turer"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => del(t.id),
    title: "Supprimer"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-trash"
  })))), t.strategyIds && t.strategyIds.length > 0 && /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '8px 0 0',
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-book",
    style: {
      marginRight: 6
    }
  }), t.strategyIds.map(stratTitle).join(', ')), t.notes && /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '8px 0 0',
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, t.notes))))), /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20,
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 14px',
      fontSize: 15
    }
  }, "Trades cl\xF4tur\xE9s ", /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      marginLeft: 8
    }
  }, closed.length)), closed.length === 0 ? /*#__PURE__*/React.createElement("p", {
    style: {
      color: 'var(--muted)',
      fontSize: 13,
      margin: 0
    }
  }, "Aucun trade cl\xF4tur\xE9. Enregistre un trade puis cl\xF4ture-le avec son prix de sortie : le taux de r\xE9ussite se construit ici.") : /*#__PURE__*/React.createElement("div", {
    style: {
      overflowX: 'auto'
    }
  }, /*#__PURE__*/React.createElement("table", {
    style: {
      width: '100%',
      borderCollapse: 'collapse',
      fontSize: 13,
      minWidth: 640
    }
  }, /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", {
    style: {
      color: 'var(--muted)',
      fontSize: 11.5,
      textTransform: 'uppercase',
      letterSpacing: '.05em'
    }
  }, /*#__PURE__*/React.createElement("th", {
    style: {
      textAlign: 'left',
      padding: '8px 10px'
    }
  }, "Paire"), /*#__PURE__*/React.createElement("th", {
    style: {
      textAlign: 'left',
      padding: '8px 10px'
    }
  }, "Sens"), /*#__PURE__*/React.createElement("th", {
    style: {
      textAlign: 'right',
      padding: '8px 10px'
    }
  }, "Entr\xE9e"), /*#__PURE__*/React.createElement("th", {
    style: {
      textAlign: 'right',
      padding: '8px 10px'
    }
  }, "Sortie"), /*#__PURE__*/React.createElement("th", {
    style: {
      textAlign: 'right',
      padding: '8px 10px'
    }
  }, "R"), /*#__PURE__*/React.createElement("th", {
    style: {
      textAlign: 'right',
      padding: '8px 10px'
    }
  }, "PnL"), /*#__PURE__*/React.createElement("th", {
    style: {
      textAlign: 'left',
      padding: '8px 10px'
    }
  }, "R\xE9sultat"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '8px 10px'
    }
  }))), /*#__PURE__*/React.createElement("tbody", null, closed.map(t => /*#__PURE__*/React.createElement("tr", {
    key: t.id,
    style: {
      borderTop: '1px solid var(--border)'
    }
  }, /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '9px 10px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--txt)',
      fontWeight: 600
    }
  }, t.pair), t.strategyIds && t.strategyIds.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--muted)',
      marginTop: 2
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-book",
    style: {
      marginRight: 4
    }
  }), t.strategyIds.map(stratTitle).join(', ').slice(0, 44))), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '9px 10px',
      color: 'var(--muted)'
    }
  }, t.direction), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '9px 10px',
      textAlign: 'right'
    }
  }, n6(t.entry)), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '9px 10px',
      textAlign: 'right'
    }
  }, n6(t.exit)), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '9px 10px',
      textAlign: 'right',
      color: t.rr > 0 ? '#34d399' : t.rr < 0 ? '#f87171' : 'var(--muted)'
    }
  }, n2(t.rr)), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '9px 10px',
      textAlign: 'right',
      color: t.pnl > 0 ? '#34d399' : t.pnl < 0 ? '#f87171' : 'var(--muted)'
    }
  }, n6(t.pnl)), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '9px 10px'
    }
  }, /*#__PURE__*/React.createElement(ResultBadge, {
    result: t.result,
    status: t.status
  })), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '9px 10px',
      textAlign: 'right'
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => del(t.id),
    title: "Supprimer"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-trash"
  }))))))))), stats && stats.byStrategy && stats.byStrategy.length > 0 && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 14px',
      fontSize: 15
    }
  }, "R\xE9ussite par strat\xE9gie"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 10
    }
  }, stats.byStrategy.map(s => /*#__PURE__*/React.createElement(StatRow, {
    key: s.key,
    s: s
  })))), stats && stats.byMarket && stats.byMarket.length > 0 && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 6px',
      fontSize: 15
    }
  }, "R\xE9ussite par march\xE9"), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 14px',
      fontSize: 12,
      color: 'var(--dim)'
    }
  }, "Instrument et unit\xE9 de temps : sur QUOI la performance est r\xE9ellement r\xE9alis\xE9e. Un trade sans march\xE9 renseign\xE9 appara\xEEt sous \xAB \u2014 \xBB."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 10
    }
  }, stats.byMarket.map(s => /*#__PURE__*/React.createElement(StatRow, {
    key: s.key,
    s: s
  }))), stats.bySource && stats.bySource.length > 0 && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '20px 0 10px',
      fontSize: 15
    }
  }, "Par source de donn\xE9es"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 10
    }
  }, stats.bySource.map(s => /*#__PURE__*/React.createElement(StatRow, {
    key: s.key,
    s: s
  }))))));
}

/**
 * Graphique TradingView OFFICIEL, par iframe.
 *
 * Pourquoi : afficher des cotations est leur métier, pas le mien. Leur graphique
 * rend n'importe quel symbole — DERIV:XAUUSD compris — exactement comme sur leur
 * site : zoom, outils de dessin, indicateurs, fuseaux, comparaison.
 *
 * L'iframe est préférée au widget JavaScript : rien à charger ni à maintenir de
 * notre côté, le navigateur de l'utilisateur va chercher le graphique directement,
 * et c'est la méthode que TradingView recommande pour une intégration simple.
 *
 * Les deux vues sont complémentaires : celle-ci pour LIRE le marché,
 * la vue « app » pour voir NOS niveaux calculés et le signal.
 */
function TradingViewChart({
  symbole,
  tf,
  height
}) {
  if (!symbole) {
    return /*#__PURE__*/React.createElement("div", {
      className: "panel",
      style: {
        padding: 24,
        textAlign: 'center',
        color: 'var(--muted)',
        fontSize: 13
      }
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-circle-info",
      style: {
        marginRight: 7
      }
    }), "Ce march\xE9 n'a pas d'\xE9quivalent TradingView.");
  }
  const intervalle = {
    '1m': '1',
    '5m': '5',
    '15m': '15',
    '30m': '30',
    '1h': '60',
    '2h': '120',
    '4h': '240',
    '8h': '480',
    '1d': 'D'
  }[tf] || '5';
  const src = 'https://s.tradingview.com/widgetembed/' + `?symbol=${encodeURIComponent(symbole)}` + `&interval=${intervalle}` + '&theme=dark&style=1&locale=fr&timezone=Etc%2FUTC' + '&withdateranges=1&hide_side_toolbar=0&allow_symbol_change=0&save_image=1' + '&studies=Volume%40tv-basicstudies';
  return /*#__PURE__*/React.createElement("iframe", {
    src: src,
    title: `Graphique TradingView ${symbole}`,
    style: {
      width: '100%',
      height,
      border: 0,
      borderRadius: 10,
      background: '#080c14'
    },
    allowFullScreen: true
  });
}

/**
 * Garde-fou : si un composant lève une erreur d'affichage, on montre un message
 * et un bouton de rechargement au lieu d'un écran vide — l'utilisateur ne doit
 * jamais se retrouver devant une page morte sans explication.
 */
class Garde extends React.Component {
  constructor(p) {
    super(p);
    this.state = {
      err: null
    };
  }
  static getDerivedStateFromError(e) {
    return {
      err: e
    };
  }
  componentDidCatch(e) {
    try {
      console.error('Erreur d\'affichage :', e && e.message);
    } catch (_) {}
  }
  render() {
    if (this.state.err) {
      return /*#__PURE__*/React.createElement("div", {
        className: "panel",
        style: {
          padding: 24,
          margin: '24px auto',
          maxWidth: 560,
          textAlign: 'center'
        }
      }, /*#__PURE__*/React.createElement("div", {
        style: {
          fontSize: 26,
          color: '#fbbf24',
          marginBottom: 10
        }
      }, /*#__PURE__*/React.createElement("i", {
        className: "fas fa-triangle-exclamation"
      })), /*#__PURE__*/React.createElement("h3", {
        style: {
          margin: '0 0 8px'
        }
      }, "Un affichage a \xE9chou\xE9"), /*#__PURE__*/React.createElement("p", {
        style: {
          color: 'var(--muted)',
          fontSize: 13,
          margin: '0 0 16px'
        }
      }, String(this.state.err && this.state.err.message || 'erreur inconnue')), /*#__PURE__*/React.createElement("button", {
        className: "btn",
        onClick: () => {
          this.setState({
            err: null
          });
          window.location.reload();
        }
      }, /*#__PURE__*/React.createElement("i", {
        className: "fas fa-rotate"
      }), "Recharger l'interface"));
    }
    return this.props.children;
  }
}

/* ══════════════ ALERTES ══════════════ */

// ── Scan complet : tous les marchés, silencieux ─────────────────────────────
// La surveillance n'alerte que sur sa liste courte. Ce panneau-ci regarde tout,
// ne prévient personne, et sert à décider quoi mettre sous surveillance.
function PanneauScan() {
  const [etat, setEtat] = useState({
    dernier: null,
    erreurs: []
  });
  const [tf, setTf] = useState('15m');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [choix, setChoix] = useState('');
  const [strategies, setStrategies] = useState([]);
  // Combien de stratégies le dernier scan a réellement évaluées. Le champ est un
  // TABLEAU : vide = moteur générique, simple repérage.
  const nbStrategies = etat && etat.dernier && Array.isArray(etat.dernier.strategies) ? etat.dernier.strategies.length : 0;
  const lire = async () => {
    try {
      const r = await api('/scan');
      const d = await r.json();
      setEtat(d);
    } catch (e) {
      setInfo(e.message);
    }
  };
  const lancer = async () => {
    setBusy(true);
    setInfo('');
    try {
      const r = await api('/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          tf,
          strategie: choix || null
        })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'scan refusé');
      setEtat({
        actif: true,
        dernier: d,
        erreurs: d.erreurs || []
      });
      setInfo(`${d.signaux} signal/signaux sur ${d.marches} marché(s) en ${(d.dureeMs / 1000).toFixed(1)} s` + (d.strategie ? ` — stratégie « ${d.strategie} »` : ' — moteur générique'));
    } catch (e) {
      setInfo(e.message);
    } finally {
      setBusy(false);
    }
  };
  // Un signal repéré ici peut passer sous surveillance en un clic : c'est le
  // seul pont entre le scan silencieux et la liste courte qui notifie.
  const ajouterAuSuivi = async x => {
    try {
      const d0 = await (await api('/alerts')).json();
      const cfg = d0.config || {};
      const marches = cfg.marches || [];
      if (marches.some(y => y.symbol === x.symbole && y.tf === x.tf)) {
        setInfo(`${x.symbole} ${x.tf} est déjà sous surveillance.`);
        return;
      }
      const r = await api('/alerts', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ...cfg,
          marches: [...marches, {
            symbol: x.symbole,
            tf: x.tf,
            provider: x.provider
          }]
        })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'ajout refusé');
      setInfo(`${x.symbole} ${x.tf} ajouté à la surveillance.`);
    } catch (e) {
      setInfo(e.message);
    }
  };
  useEffect(() => {
    lire();
    // Stratégies réellement exécutables, pour scanner AVEC leurs règles.
    fetch('/api/strategies/profiles', {
      credentials: 'same-origin'
    }).then(r => r.json()).then(d => setStrategies((d.profils || []).filter(x => x && x.executable !== false))).catch(() => setStrategies([]));
  }, []);
  const dernier = etat.dernier;
  const lignes = dernier && dernier.resultats || [];
  return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 17,
      fontWeight: 800,
      margin: '0 0 6px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-radar",
    style: {
      color: '#38bdf8',
      marginRight: 9
    }
  }), "Scan du march\xE9"), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 14px',
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Tous les march\xE9s disponibles, ", /*#__PURE__*/React.createElement("b", null, "sans aucune notification"), ". C'est le rep\xE9rage ; la surveillance reste seule \xE0 pr\xE9venir.", ' ', /*#__PURE__*/React.createElement("b", null, "Ce panneau n'\xE9value pas tes strat\xE9gies"), " : sans strat\xE9gie choisie, il utilise le moteur g\xE9n\xE9rique (toutes les r\xE8gles r\xE9unies), qui ne valide aucune fiche en particulier et ne parcourt qu'UNE unit\xE9 de temps \xE0 la fois."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 9,
      alignItems: 'center',
      flexWrap: 'wrap',
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Unit\xE9 du scan",
    style: {
      margin: 0,
      width: 'auto'
    },
    value: tf,
    onChange: e => setTf(e.target.value)
  }, ['5m', '15m', '1h', '2h', '4h', '8h'].map(t => /*#__PURE__*/React.createElement("option", {
    key: t,
    value: t
  }, t))), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Strat\xE9gie appliqu\xE9e au scan",
    style: {
      margin: 0,
      width: 'auto',
      maxWidth: 260
    },
    value: choix,
    onChange: e => setChoix(e.target.value)
  }, /*#__PURE__*/React.createElement("option", {
    value: ""
  }, "Moteur g\xE9n\xE9rique"), strategies.map(x => /*#__PURE__*/React.createElement("option", {
    key: x.id,
    value: x.id
  }, x.titre || x.id))), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    onClick: lancer,
    disabled: busy
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-play"
  }), busy ? 'Scan en cours…' : 'Lancer le scan'), dernier && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--dim)'
    }
  }, new Date(dernier.at).toLocaleString('fr-FR'), " \xB7 ", (dernier.tfs || [dernier.tf]).join(' + '), " \xB7 ", dernier.marches, " march\xE9(s) \xB7 ", dernier.signaux, " signal/signaux \xB7 ", nbStrategies === 0 ? 'aucune stratégie (générique)' : nbStrategies + ' stratégie(s)')), dernier && /*#__PURE__*/React.createElement("div", {
    style: {
      marginBottom: 10,
      padding: '8px 11px',
      borderRadius: 8,
      fontSize: 12,
      background: nbStrategies ? 'rgba(52,211,153,.08)' : 'rgba(245,158,11,.09)',
      border: `1px solid ${nbStrategies ? 'rgba(52,211,153,.3)' : 'rgba(245,158,11,.3)'}`,
      color: nbStrategies ? '#6ee7b7' : '#fbbf24'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${nbStrategies ? 'fa-book' : 'fa-triangle-exclamation'}`,
    style: {
      marginRight: 7
    }
  }), nbStrategies ? /*#__PURE__*/React.createElement(React.Fragment, null, "Scan avec ", /*#__PURE__*/React.createElement("b", null, nbStrategies, " strat\xE9gie", nbStrategies > 1 ? 's' : ''), " \u2014 leurs r\xE8gles et leurs seuils. Chaque ligne est un signal DE la strat\xE9gie nomm\xE9e.") : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("b", null, "Moteur g\xE9n\xE9rique"), " \u2014 aucune strat\xE9gie n'a \xE9t\xE9 \xE9valu\xE9e. Ce r\xE9sultat est un rep\xE9rage, pas une validation. Unit\xE9s : ", (dernier.tfs || [dernier.tf]).join(', '), "."), nbStrategies > 0 && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, ' ', "\xC9valu\xE9es : ", /*#__PURE__*/React.createElement("b", null, dernier.strategies.join(', ')), ".")), info && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: '#93c5fd',
      marginBottom: 10
    }
  }, info), !lignes.length && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: 'var(--dim)'
    }
  }, "Aucun signal directionnel au dernier passage. Lance un scan pour rafra\xEEchir."), lignes.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 6
    }
  }, lignes.slice(0, 40).map((x, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 10,
      alignItems: 'center',
      fontSize: 12.5,
      paddingBottom: 6,
      borderBottom: '1px solid rgba(27,36,51,.5)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#fff'
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      color: x.direction === 'BUY' ? '#34d399' : '#f87171'
    }
  }, x.direction), ' ', x.symbole, " ", /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, "\xB7 ", x.tf)), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, "force ", Number(x.force || 0).toFixed(2), " \xB7 ", x.status || '—', " \xB7 ", x.confirmations || 0, " r\xE8gle(s)", ' ', x.strategie ? /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 9.5,
      background: 'rgba(52,211,153,.14)',
      color: '#6ee7b7'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-book",
    style: {
      fontSize: 8
    }
  }), x.strategie) : /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 9.5,
      background: 'rgba(245,158,11,.14)',
      color: '#fbbf24'
    },
    title: "Rep\xE9r\xE9 par le moteur g\xE9n\xE9rique : aucune fiche de strat\xE9gie n'a \xE9t\xE9 appliqu\xE9e."
  }, "g\xE9n\xE9rique")), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => ajouterAuSuivi(x),
    title: "Ajouter \xE0 la liste de surveillance"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bell"
  }), "Surveiller")))), (etat.erreurs || []).length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, "Ignor\xE9s : ", etat.erreurs.slice(0, 6).join(' · ')));
}
function Alertes() {
  const [section, setSection] = useState('watch');
  const [cfg, setCfg] = useState(null);
  // Stratégies de la base : la surveillance peut les appliquer, au lieu de
  // tourner en mode auto (toutes les règles) et d'ignorer la sélection.
  const [profils, setProfils] = useState([]);
  const [stratOuvert, setStratOuvert] = useState(false);
  // Les marchés proposés viennent de la même source que l'onglet Direct.
  const [meta, setMeta] = useState({
    symbols: [],
    timeframes: []
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [nouveau, setNouveau] = useState({
    symbol: 'frxXAUUSD',
    tf: '15m',
    provider: 'deriv'
  });
  const [compte, setCompte] = useState(null);
  // Telegram : conversations trouvées automatiquement à partir du jeton du bot.
  const [chatsTg, setChatsTg] = useState([]);
  const [aideTg, setAideTg] = useState('');
  const [tgBusy, setTgBusy] = useState(false);
  const [alerteDiagnostic, setAlerteDiagnostic] = useState(null);
  const [alerteDiagnosticLoading, setAlerteDiagnosticLoading] = useState(false);
  const [alerteDiagnosticError, setAlerteDiagnosticError] = useState('');
  const verifierSansEnvoi = async () => {
    setAlerteDiagnostic(null);
    setAlerteDiagnosticLoading(true);
    setAlerteDiagnosticError('');
    try {
      const r = await api('/alerts/diagnostic');
      const d = await r.json();
      if (!r.ok || !d.success) throw Error(d.error || 'Diagnostic indisponible');
      setAlerteDiagnostic(d);
    } catch (e) {
      setAlerteDiagnosticError(e.message);
    } finally {
      setAlerteDiagnosticLoading(false);
    }
  };
  // Push navigateur : actif | inactif | refuse | non-supporte | non-configure | inconnu
  const [pushEtat, setPushEtat] = useState('inconnu');
  const [pushInfo, setPushInfo] = useState('');
  const [pushBusy, setPushBusy] = useState(false);

  /**
   * Cherche la conversation Telegram à partir du jeton du bot.
   * L'utilisateur n'a pas à connaître son « chat id » : il écrit à son bot, et
   * l'app le retrouve. Sinon, il faudrait aller le pêcher dans une URL d'API.
   */
  const trouverTelegram = async () => {
    setTgBusy(true);
    setErr('');
    setMsg('');
    setAideTg('');
    setChatsTg([]);
    try {
      const r = await api('/alerts/telegram/trouver', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          token: cfg && cfg.telegramToken || ''
        })
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      if (d.trouve) {
        setChatsTg(d.chats || []);
        setMsg(`Conversation${(d.chats || []).length > 1 ? 's' : ''} trouvée${(d.chats || []).length > 1 ? 's' : ''} : ` + (d.chats || []).map(c => `${c.nom} (${c.id})`).join(' · '));
      } else {
        setAideTg(d.aide || 'Aucune conversation trouvée.');
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setTgBusy(false);
    }
  };

  /** Envoie un vrai message Telegram : si ça arrive sur le téléphone, c'est branché. */
  const testerTelegram = async () => {
    setTgBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await api('/alerts/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          canal: 'telegram'
        })
      });
      const d = await r.json();
      if (d.error) throw new Error(d.error);
      setMsg(d.message || 'Message envoyé : regarde ton Telegram.');
    } catch (e) {
      setErr(e.message);
    } finally {
      setTgBusy(false);
    }
  };
  const [tgPolling, setTgPolling] = useState(false);
  const syncCommandesTelegram = async () => {
    setTgBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await api('/alerts/telegram/sync-commands', {
        method: 'POST'
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) throw new Error(d.error || 'Synchronisation refusée');
      setMsg(`${d.synced || 22} commandes Telegram synchronisées dans le menu du bot.`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setTgBusy(false);
    }
  };
  const enregistrerWebhookTelegram = async () => {
    setTgBusy(true);
    setErr('');
    setMsg('');
    try {
      const defUrl = `${window.location.origin}/api/alerts/telegram/webhook`;
      const r = await api('/alerts/telegram/set-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          url: defUrl
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) throw new Error(d.error || 'Enregistrement webhook refusé');
      setTgPolling(false);
      setMsg(`Webhook Telegram enregistré sur ${d.url || defUrl}`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setTgBusy(false);
    }
  };
  const togglePollingTelegram = async () => {
    setTgBusy(true);
    setErr('');
    setMsg('');
    try {
      const endpoint = tgPolling ? '/alerts/telegram/polling/stop' : '/alerts/telegram/polling/start';
      const r = await api(endpoint, {
        method: 'POST'
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) throw new Error(d.error || 'Basculer le polling local impossible');
      const active = !!d.polling?.running;
      setTgPolling(active);
      setMsg(active ? 'Mode polling local Telegram activé (getUpdates).' : 'Mode polling local Telegram arrêté.');
    } catch (e) {
      setErr(e.message);
    } finally {
      setTgBusy(false);
    }
  };
  const load = async () => {
    try {
      const r = await api('/alerts');
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Lecture impossible');
      setCfg(d.config || null);
    } catch (e) {
      setErr(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    (async () => {
      try {
        const r = await api('/market/symbols');
        const d = await r.json();
        if (d.success) setMeta({
          symbols: d.symbols || [],
          timeframes: d.timeframes || []
        });
      } catch (e) {}
    })();
  }, []);

  // Profils de stratégies : mêmes que l'onglet Direct (une seule source).
  useEffect(() => {
    (async () => {
      try {
        const r = await api('/strategies/profiles');
        const d = await r.json();
        if (d.success) setProfils(d.profils || []);
      } catch (e) {}
    })();
  }, []);
  const sauver = async patch => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await api('/alerts', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ...cfg,
          ...patch
        })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Enregistrement refusé');
      setCfg(d.config);
      setMsg('Réglages enregistrés.');
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const tester = async () => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await api('/alerts/test', {
        method: 'POST'
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Envoi impossible');
      setMsg(`Email de test envoyé à ${d.to}.`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const controler = async () => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await api('/alerts/verifier', {
        method: 'POST'
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Contrôle impossible');
      setCompte(d);
      setMsg(d.envoyes ? `${d.envoyes} alerte(s) envoyée(s).` : 'Aucun signal confirmé pour l\'instant.');
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Notifications push : l'abonnement vit dans le navigateur (PushManager),
   * sa copie côté serveur sert à l'envoi. Sans worker actif ni clé VAPID,
   * chaque étape dit pourquoi au lieu de se taire.
   */
  const cleVersU8 = base64 => {
    const pad = '='.repeat((4 - base64.length % 4) % 4);
    const bin = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const etatPush = async () => {
    setPushInfo('');
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setPushEtat('non-supporte');
      return;
    }
    try {
      const cfgPush = await (await api('/push/config')).json();
      if (!cfgPush.pret || !cfgPush.clePublique) {
        setPushEtat('non-configure');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setPushEtat(sub ? 'actif' : Notification.permission === 'denied' ? 'refuse' : 'inactif');
    } catch (e) {
      setPushEtat('inconnu');
      setPushInfo(e.message);
    }
  };
  const activerPush = async () => {
    setPushBusy(true);
    setPushInfo('');
    try {
      const cfgPush = await (await api('/push/config')).json();
      if (!cfgPush.pret || !cfgPush.clePublique) throw new Error('Push non configuré côté serveur (clés VAPID manquantes).');
      if (Notification.permission === 'denied') throw new Error('Notifications refusées : autorise-les dans les réglages du site.');
      if (Notification.permission !== 'granted') {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') throw new Error('Autorisation refusée.');
      }
      const reg = await navigator.serviceWorker.register('/sw.js');
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: cleVersU8(cfgPush.clePublique)
      });
      const r = await api('/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subscription: sub.toJSON()
        })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Enregistrement refusé');
      setPushEtat('actif');
      setMsg('Notifications push activées sur cet appareil.');
    } catch (e) {
      setPushInfo(e.message);
      await etatPush();
    } finally {
      setPushBusy(false);
    }
  };
  const desactiverPush = async () => {
    setPushBusy(true);
    setPushInfo('');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      const endpoint = sub ? sub.endpoint : null;
      if (sub) await sub.unsubscribe();
      await api('/push/subscribe', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          endpoint
        })
      });
      setPushEtat('inactif');
    } catch (e) {
      setPushInfo(e.message);
    } finally {
      setPushBusy(false);
    }
  };
  useEffect(() => {
    etatPush();
  }, []);
  const ajouterMarche = () => {
    if (!nouveau.symbol) return;
    const m = cfg.marches || [];
    if (m.some(x => x.symbol === nouveau.symbol && x.tf === nouveau.tf && x.provider === nouveau.provider)) return;
    sauver({
      marches: [...m, {
        ...nouveau
      }]
    });
  };
  const retirerMarche = i => sauver({
    marches: (cfg.marches || []).filter((_, k) => k !== i)
  });
  if (!cfg) return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 28,
      textAlign: 'center',
      color: 'var(--muted)'
    }
  }, err ? err : 'Chargement des réglages…');
  const libelle = (sym, prov) => {
    const s = (meta.symbols || []).find(x => x.symbol === sym && x.provider === prov);
    return s ? s.tv || s.label : `${prov}:${sym}`;
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "workspace-page alerts-workspace"
  }, /*#__PURE__*/React.createElement(WorkspaceTabs, {
    label: "Sections des alertes",
    value: section,
    onChange: setSection,
    items: [['watch', 'Surveillance', 'fa-satellite-dish'], ['email', 'Email', 'fa-envelope'], ['telegram', 'Telegram', 'fa-paper-plane'], ['push', 'Notifications push', 'fa-bell'], ['recipe', 'Recette [TEST]', 'fa-clipboard-check'], ['history', 'Historique', 'fa-clock-rotate-left']]
  }), section === 'recipe' && window.DeliveryRecipePanel && /*#__PURE__*/React.createElement(window.DeliveryRecipePanel, {
    api: api,
    configured: Boolean(cfg?.telegramToken && cfg?.telegramChat && cfg?.email)
  }), msg && /*#__PURE__*/React.createElement("div", {
    className: "panel workspace-feedback",
    role: "status"
  }, msg), err && /*#__PURE__*/React.createElement("div", {
    className: "panel workspace-feedback workspace-feedback-error",
    role: "alert"
  }, err), /*#__PURE__*/React.createElement("section", {
    className: "panel workspace-section",
    hidden: section !== 'telegram',
    "aria-label": "Diagnostic alertes Telegram",
    style: {
      padding: 16
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 17,
      margin: '0 0 7px'
    }
  }, "Diagnostic alertes Telegram"), /*#__PURE__*/React.createElement("p", {
    style: {
      color: 'var(--muted)'
    }
  }, "V\xE9rifie la configuration enregistr\xE9e, sans envoyer de message. Cela ne prouve pas la livraison."), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    disabled: alerteDiagnosticLoading,
    onClick: verifierSansEnvoi
  }, alerteDiagnosticLoading ? 'Vérification…' : 'Vérifier sans envoyer'), alerteDiagnosticError && /*#__PURE__*/React.createElement("p", {
    role: "alert"
  }, alerteDiagnosticError), alerteDiagnostic && /*#__PURE__*/React.createElement("div", {
    role: "status",
    style: {
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("b", null, alerteDiagnostic.pret ? 'Configuration prête, livraison non testée' : 'Configuration non prête pour Telegram'), /*#__PURE__*/React.createElement("p", null, "March\xE9s surveill\xE9s : ", alerteDiagnostic.marches, " \xB7 ", alerteDiagnostic.strategies, " fiche(s) s\xE9lectionn\xE9e(s)"), alerteDiagnostic.manques?.length > 0 && /*#__PURE__*/React.createElement("ul", null, alerteDiagnostic.manques.map(motif => /*#__PURE__*/React.createElement("li", {
    key: motif
  }, motif))), Number.isInteger(alerteDiagnostic.strategiesPubliables) && /*#__PURE__*/React.createElement("p", null, alerteDiagnostic.strategiesPubliables, " version(s) publiable(s) \xB7 ", alerteDiagnostic.modeStrategies === 'toutes_validees' ? 'toutes les stratégies validées' : 'sélection manuelle'), alerteDiagnostic.fiches?.length > 0 && /*#__PURE__*/React.createElement("details", null, /*#__PURE__*/React.createElement("summary", null, "\xC9tat par strat\xE9gie"), /*#__PURE__*/React.createElement("ul", null, alerteDiagnostic.fiches.map((p, i) => /*#__PURE__*/React.createElement("li", {
    key: p.id || i
  }, p.titre || 'Fiche indisponible', p.version ? ' v' + p.version : '', " : ", p.publiable ? 'publiable' : p.raison)))))), /*#__PURE__*/React.createElement("section", {
    className: "panel workspace-section",
    hidden: section !== 'watch',
    style: {
      padding: 18
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      fontSize: 16,
      margin: '0 0 12px'
    }
  }, "Param\xE8tres de surveillance"), /*#__PURE__*/React.createElement("p", {
    className: "workspace-muted"
  }, "Les deux canaux (email et Telegram) fonctionnent ensemble lorsqu\u2019ils sont configur\xE9s. V\xE9rifiez chacun s\xE9par\xE9ment : une configuration pr\xEAte ne prouve pas la livraison."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 12,
      gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))'
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Surveillance"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "\xC9tat de l'alerte",
    style: {
      margin: 0
    },
    value: cfg.actif ? 'on' : 'off',
    onChange: e => sauver({
      actif: e.target.value === 'on'
    })
  }, /*#__PURE__*/React.createElement("option", {
    value: "off"
  }, "d\xE9sactiv\xE9e"), /*#__PURE__*/React.createElement("option", {
    value: "on"
  }, "active"))), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Force minimale : ", Math.round((cfg.forceMin || 0) * 100), " %"), /*#__PURE__*/React.createElement("input", {
    type: "range",
    min: "0",
    max: "100",
    step: "5",
    value: Math.round((cfg.forceMin || 0) * 100),
    onChange: e => setCfg({
      ...cfg,
      forceMin: Number(e.target.value) / 100
    }),
    onPointerUp: () => sauver({
      forceMin: cfg.forceMin
    }),
    onKeyUp: e => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) sauver({
        forceMin: cfg.forceMin
      });
    }
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Intervalle de contr\xF4le (s)"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      margin: 0
    },
    type: "number",
    min: "15",
    max: "3600",
    value: cfg.intervalleSec || 60,
    onChange: e => setCfg({
      ...cfg,
      intervalleSec: Number(e.target.value)
    }),
    onBlur: () => sauver({
      intervalleSec: cfg.intervalleSec
    })
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Silence entre deux rappels (min)"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      margin: 0
    },
    type: "number",
    min: "0",
    max: "1440",
    value: cfg.cooldownMin === undefined ? 30 : cfg.cooldownMin,
    onChange: e => setCfg({
      ...cfg,
      cooldownMin: Number(e.target.value)
    }),
    onBlur: () => sauver({
      cooldownMin: cfg.cooldownMin
    })
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11,
      color: 'var(--dim)'
    }
  }, "0 = aucun rappel. Un m\xEAme signal ne repart pas avant ce d\xE9lai."))), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    onClick: controler,
    disabled: busy
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-magnifying-glass-chart"
  }), "V\xE9rifier maintenant")), compte && compte.marches && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 14,
      fontSize: 12.5,
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)'
    }
  }, "Dernier contr\xF4le :"), compte.marches.map((m, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, libelle(m.symbol, m.provider), " ", m.tf), /*#__PURE__*/React.createElement("span", {
    style: {
      color: /ALERTE/.test(m.verdict) ? '#6ee7b7' : 'var(--dim)'
    }
  }, m.verdict))))), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: section !== 'watch'
  }, /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 17,
      fontWeight: 800,
      margin: '0 0 6px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-list-check",
    style: {
      color: '#60a5fa',
      marginRight: 9
    }
  }), "Strat\xE9gies appliqu\xE9es \xE0 la surveillance"), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 14px',
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Choisis les strat\xE9gies que la surveillance doit \xE9valuer. Chacune rend son propre signal avec ses r\xE8gles et son unit\xE9 d\u2019ex\xE9cution. Sans s\xE9lection manuelle, toutes les versions valid\xE9es sont surveill\xE9es ind\xE9pendamment."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => setStratOuvert(o => !o)
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-chevron-down"
  }), (cfg.strategies || []).length ? `${(cfg.strategies || []).length} stratégie(s) surveillée(s)` : 'Choisir les stratégies'), (cfg.strategies || []).length > 0 && /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    disabled: busy,
    onClick: () => sauver({
      strategies: []
    })
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-rotate-left"
  }), " Revenir au mode auto"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, profils.length, " disponible(s) dans la base")), (cfg.strategies || []).length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 6,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, (cfg.strategies || []).map(id => {
    const p = profils.find(x => x.id === id);
    return /*#__PURE__*/React.createElement("span", {
      key: id,
      className: "tag",
      title: p ? (p.regles || []).join('+') : id,
      style: {
        borderColor: 'rgba(96,165,250,.4)',
        color: '#93c5fd'
      }
    }, (p && p.titre ? p.titre : id).slice(0, 46));
  })), stratOuvert && /*#__PURE__*/React.createElement("div", {
    style: {
      maxHeight: 300,
      overflowY: 'auto',
      padding: '10px 12px',
      borderRadius: 10,
      background: 'rgba(148,163,184,.04)',
      border: '1px solid rgba(148,163,184,.16)'
    }
  }, profils.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Aucune strat\xE9gie dans la base. Ajoute-en dans l'onglet \xAB Ajouter \xBB."), profils.map(p => {
    const coche = (cfg.strategies || []).includes(p.id);
    return /*#__PURE__*/React.createElement("label", {
      key: p.id,
      style: {
        display: 'flex',
        gap: 9,
        alignItems: 'center',
        padding: '5px 2px',
        fontSize: 12.5,
        cursor: 'pointer'
      }
    }, /*#__PURE__*/React.createElement("input", {
      type: "checkbox",
      checked: coche,
      readOnly: true,
      onClick: () => {
        const actuelles = cfg.strategies || [];
        const suivantes = coche ? actuelles.filter(x => x !== p.id) : [...actuelles, p.id];
        sauver({
          strategies: suivantes
        });
      }
    }), /*#__PURE__*/React.createElement("span", {
      style: {
        flex: 1
      }
    }, p.titre), /*#__PURE__*/React.createElement("span", {
      className: "tag",
      style: {
        fontSize: 10
      }
    }, (p.regles || []).join('+')), (p.timeframes || []).length > 0 && /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 10,
        color: 'var(--dim)'
      }
    }, p.timeframes.join('/')));
  }))))), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: section !== 'email'
  }, /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 17,
      fontWeight: 800,
      margin: '0 0 6px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bell",
    style: {
      color: '#fbbf24',
      marginRight: 9
    }
  }), "Alertes par email"), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 16px',
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Configure la destination email et les param\xE8tres de surveillance. Un envoi de test ne confirme pas la r\xE9ception d\u2019un signal r\xE9el."), /*#__PURE__*/React.createElement("div", {
    className: "workspace-alert-email"
  }, /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Adresse de r\xE9ception"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      margin: 0
    },
    value: cfg.email || '',
    placeholder: "ton@email.com",
    onChange: e => setCfg({
      ...cfg,
      email: e.target.value
    }),
    onBlur: () => sauver({
      email: cfg.email
    })
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 10,
      marginTop: 16,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn",
    onClick: tester,
    disabled: busy
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-paper-plane"
  }), "Envoyer un email de test"))))), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: section !== 'telegram'
  }, /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 17,
      fontWeight: 800,
      margin: '0 0 6px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fab fa-telegram",
    style: {
      color: '#29b6f6',
      marginRight: 9
    }
  }), "Alertes Telegram"), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 16px',
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Configure le bot et la conversation de r\xE9ception. Teste le canal ind\xE9pendamment de la publication des signaux."), /*#__PURE__*/React.createElement("details", {
    className: "workspace-help"
  }, /*#__PURE__*/React.createElement("summary", null, "Configurer un bot Telegram"), /*#__PURE__*/React.createElement("ol", {
    style: {
      margin: '8px 0 16px',
      paddingLeft: 20,
      fontSize: 12.5,
      color: 'var(--muted)',
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("li", null, "Ouvre Telegram et cherche ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#e2e8f0'
    }
  }, "@BotFather")), /*#__PURE__*/React.createElement("li", null, "Envoie-lui ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#e2e8f0'
    }
  }, "/newbot"), " et suis ses deux questions (nom, puis identifiant finissant par \xAB bot \xBB)"), /*#__PURE__*/React.createElement("li", null, "Il te donne un ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#e2e8f0'
    }
  }, "jeton"), " (une longue suite de chiffres et de lettres) : colle-le ci-dessous"), /*#__PURE__*/React.createElement("li", null, "Cherche ton bot par son nom et envoie-lui ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#e2e8f0'
    }
  }, "salut"), ", puis clique sur \xAB Trouver ma conversation \xBB"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 12,
      gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))'
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Jeton du bot (donn\xE9 par BotFather)"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      margin: 0
    },
    value: cfg && cfg.telegramToken || '',
    placeholder: "123456789:AAE\u2026",
    onChange: e => setCfg({
      ...cfg,
      telegramToken: e.target.value
    }),
    onBlur: () => sauver({
      telegramToken: cfg && cfg.telegramToken || ''
    })
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      display: 'grid',
      gap: 5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Conversation (remplie automatiquement)"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    style: {
      margin: 0
    },
    value: cfg && cfg.telegramChat || '',
    placeholder: "trouv\xE9 par le bouton ci-dessous",
    onChange: e => setCfg({
      ...cfg,
      telegramChat: e.target.value
    }),
    onBlur: () => sauver({
      telegramChat: cfg && cfg.telegramChat || ''
    })
  }))), chatsTg.length > 1 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12,
      display: 'grid',
      gap: 6
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: 'var(--muted)'
    }
  }, "Plusieurs conversations : choisis la bonne"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 7,
      flexWrap: 'wrap'
    }
  }, chatsTg.map((c, i) => /*#__PURE__*/React.createElement("button", {
    key: i,
    className: "btn ghost sm",
    onClick: () => sauver({
      telegramChat: String(c.id)
    })
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-comment"
  }), c.nom, " \xB7 ", c.id)))), aideTg && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12,
      padding: '9px 12px',
      borderRadius: 8,
      fontSize: 12.5,
      background: 'rgba(251,191,36,.1)',
      color: '#fcd34d'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-info",
    style: {
      marginRight: 7
    }
  }), aideTg), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 9,
      flexWrap: 'wrap',
      marginTop: 16
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    onClick: trouverTelegram,
    disabled: tgBusy || !cfg || !cfg.telegramToken
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-magnifying-glass"
  }), "Trouver ma conversation"), /*#__PURE__*/React.createElement("button", {
    className: "btn ok",
    onClick: testerTelegram,
    disabled: tgBusy || !cfg || !cfg.telegramToken || !cfg.telegramChat
  }, /*#__PURE__*/React.createElement("i", {
    className: "fab fa-telegram"
  }), "Envoyer un message d'essai"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    onClick: syncCommandesTelegram,
    disabled: tgBusy || !cfg || !cfg.telegramToken
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-terminal"
  }), "Synchroniser les 22 commandes"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    onClick: enregistrerWebhookTelegram,
    disabled: tgBusy || !cfg || !cfg.telegramToken
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-link"
  }), "Enregistrer le Webhook Telegram"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    onClick: togglePollingTelegram,
    disabled: tgBusy || !cfg || !cfg.telegramToken || !cfg.telegramChat
  }, /*#__PURE__*/React.createElement("i", {
    className: tgPolling ? 'fas fa-stop-circle' : 'fas fa-sync-alt'
  }), tgPolling ? 'Arrêter le polling local' : 'Mode polling local'), /*#__PURE__*/React.createElement("span", {
    style: {
      alignSelf: 'center',
      fontSize: 12,
      color: cfg && cfg.telegramToken && cfg.telegramChat ? '#6ee7b7' : 'var(--dim)'
    }
  }, cfg && cfg.telegramToken && cfg.telegramChat ? 'Telegram est configuré' : 'à configurer'))))), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: section !== 'push'
  }, /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h2", {
    style: {
      fontSize: 17,
      fontWeight: 800,
      margin: '0 0 6px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bell",
    style: {
      color: '#60a5fa',
      marginRight: 9
    }
  }), "Notifications push"), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 16px',
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, "Le signal confirm\xE9 s'affiche sur ton appareil, m\xEAme si l'onglet est ferm\xE9 (le navigateur doit rester ouvert)."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 9,
      flexWrap: 'wrap',
      alignItems: 'center'
    }
  }, pushEtat !== 'actif' ? /*#__PURE__*/React.createElement("button", {
    className: "btn",
    onClick: activerPush,
    disabled: pushBusy
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bell"
  }), "Activer les notifications") : /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    onClick: desactiverPush,
    disabled: pushBusy
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-bell-slash"
  }), "D\xE9sactiver sur cet appareil"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: etatPush,
    disabled: pushBusy
  }, "Actualiser l'\xE9tat"), /*#__PURE__*/React.createElement("span", {
    style: {
      alignSelf: 'center',
      fontSize: 12,
      color: pushEtat === 'actif' ? '#6ee7b7' : 'var(--dim)'
    }
  }, pushEtat === 'actif' ? 'push actif sur cet appareil' : pushEtat === 'inactif' ? 'push inactif' : pushEtat === 'refuse' ? 'notifications refusées par le navigateur' : pushEtat === 'non-supporte' ? 'navigateur incompatible' : pushEtat === 'non-configure' ? 'clés VAPID manquantes côté serveur' : 'état inconnu')), pushInfo && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12,
      padding: '9px 12px',
      borderRadius: 8,
      fontSize: 12.5,
      background: 'rgba(251,191,36,.1)',
      color: '#fcd34d'
    }
  }, pushInfo)))), /*#__PURE__*/React.createElement("div", {
    className: "workspace-pane",
    hidden: section !== 'watch'
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 12px',
      fontSize: 15
    }
  }, (cfg.marches || []).length, " march\xE9(s) surveill\xE9(s)"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      flexWrap: 'wrap',
      marginBottom: 14
    }
  }, /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Fournisseur du nouveau symbole",
    style: {
      margin: 0,
      width: 'auto'
    },
    value: nouveau.provider,
    onChange: e => setNouveau({
      ...nouveau,
      symbol: '',
      provider: e.target.value
    })
  }, /*#__PURE__*/React.createElement("option", {
    value: "deriv"
  }, "Deriv"), /*#__PURE__*/React.createElement("option", {
    value: "binance"
  }, "Binance")), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Symbole surveill\xE9",
    style: {
      margin: 0,
      width: 'auto'
    },
    value: nouveau.symbol,
    onChange: e => setNouveau({
      ...nouveau,
      symbol: e.target.value
    })
  }, /*#__PURE__*/React.createElement("option", {
    value: ""
  }, "\u2014 march\xE9 \u2014"), (meta.symbols || []).filter(s => s.provider === nouveau.provider).map(s => /*#__PURE__*/React.createElement("option", {
    key: s.symbol,
    value: s.symbol
  }, s.tv || s.label))), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Unit\xE9 de temps surveill\xE9e",
    style: {
      margin: 0,
      width: 'auto'
    },
    value: nouveau.tf,
    onChange: e => setNouveau({
      ...nouveau,
      tf: e.target.value
    })
  }, (meta.timeframes || []).map(t => /*#__PURE__*/React.createElement("option", {
    key: t,
    value: t
  }, t))), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: ajouterMarche,
    disabled: busy || !nouveau.symbol
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plus"
  }), "Ajouter")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 7
    }
  }, (cfg.marches || []).map((m, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
      paddingBottom: 7,
      borderBottom: '1px solid rgba(27,36,51,.5)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 13,
      color: '#fff'
    }
  }, libelle(m.symbol, m.provider), " ", /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, "\xB7 ", m.tf), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)',
      fontSize: 11.5
    }
  }, ' · ', (cfg.strategies || []).length || 'toutes', " strat\xE9gie(s)", (cfg.strategies || []).length === 1 ? '' : ''), (() => {
    // Dernière alerte pour ce marché : dit si le cooldown court encore.
    const d = (cfg.derniers || []).find(a => a.symbol === m.symbol && a.tf === m.tf);
    if (!d) return null;
    const reste = Math.max(0, Math.round((Number(cfg.cooldownMin === undefined ? 30 : cfg.cooldownMin) * 60_000 - (Date.now() - new Date(d.at).getTime())) / 60_000));
    return /*#__PURE__*/React.createElement("span", {
      style: {
        color: reste > 0 ? '#fbbf24' : 'var(--dim)',
        fontSize: 11.5
      }
    }, ' · ', reste > 0 ? `silence ${reste} min` : 'prêt');
  })()), /*#__PURE__*/React.createElement("button", {
    onClick: () => retirerMarche(i),
    disabled: busy,
    style: {
      background: 'none',
      border: 'none',
      color: '#f87171',
      cursor: 'pointer',
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-trash"
  })))), !(cfg.marches || []).length && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)',
      fontSize: 12.5
    }
  }, "Aucun march\xE9 surveill\xE9."))), /*#__PURE__*/React.createElement(PanneauScan, null)), /*#__PURE__*/React.createElement("div", {
    className: "panel workspace-section",
    hidden: section !== 'history',
    style: {
      padding: 20
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 12px',
      fontSize: 15
    }
  }, "Alertes envoy\xE9es"), !(cfg.derniers || []).length && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)',
      fontSize: 12.5
    }
  }, "Aucune alerte envoy\xE9e pour l'instant."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 8
    }
  }, (cfg.derniers || []).map((a, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 12,
      flexWrap: 'wrap',
      fontSize: 12.5,
      paddingBottom: 7,
      borderBottom: '1px solid rgba(27,36,51,.5)'
    }
  }, /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: a.direction === 'BUY' ? '#34d399' : '#f87171'
    }
  }, a.direction), ' ', libelle(a.symbol, a.provider), " \xB7 ", a.tf), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, "force ", a.forceNiveau || '—', " (", Number(a.strength || 0).toFixed(2), "/1) \xB7 ", new Date(a.at).toLocaleString('fr-FR')))))));
}

/* ══════════════ TERMES ══════════════ */

/**
 * Le vocabulaire du moteur, chaque terme relié à l'endroit de l'interface où
 * il est calculé. Sans ça, les sigles restent opaques : on voit « BOS » ou
 * « FVG » sans savoir ce que l'application a réellement mesuré.
 */
const LEXIQUE = [{
  f: 'Structure',
  sigle: 'BOS',
  nom: 'Break of Structure',
  fr: 'rupture de structure',
  def: "Clôture au-delà du dernier sommet (ou creux) DANS le sens de la tendance : le mouvement se poursuit.",
  ou: "Règle R2 · panneaux « Structure calculée » et « éléments identifiés »"
}, {
  f: 'Structure',
  sigle: 'CHoCH',
  nom: 'Change of Character',
  fr: 'changement de caractère',
  def: "Première cassure CONTRE la tendance en place : le marché change de camp, retournement possible.",
  ou: "Règle R2 (nommée « changement de caractère » dans le verdict)"
}, {
  f: 'Structure',
  sigle: 'MSS',
  nom: 'Market Structure Shift',
  fr: 'décalage de structure',
  def: "Cassure qui invalide la structure précédente — un CHoCH suivi d'une prise de liquidité.",
  ou: "Déduit du verdict quand un CHoCH apparaît après un balayage"
}, {
  f: 'Structure',
  sigle: 'HH / HL',
  nom: 'Higher High / Higher Low',
  fr: 'sommet / creux ascendants',
  def: "Séquence qui définit une tendance haussière : chaque sommet et chaque creux monte.",
  ou: "Ligne « Récent » du panneau « Structure calculée »"
}, {
  f: 'Structure',
  sigle: 'LH / LL',
  nom: 'Lower High / Lower Low',
  fr: 'sommet / creux descendants',
  def: "Séquence qui définit une tendance baissière : chaque sommet et chaque creux descend.",
  ou: "Ligne « Récent » du panneau « Structure calculée »"
}, {
  f: 'Structure',
  sigle: 'Swing',
  nom: 'Swing high / low',
  fr: 'sommet ou creux local',
  def: "Point plus haut (ou plus bas) que les bougies voisines. Base de toute la lecture de structure.",
  ou: "Fenêtre réglable par stratégie (« Fenêtre des swings »)"
}, {
  f: 'Zones',
  sigle: 'OB',
  nom: 'Order Block',
  fr: 'bloc d’ordres',
  def: "Dernière bougie de sens opposé avant une impulsion : la zone où de gros ordres ont été passés.",
  ou: "Règle R3 · section « order blocks » de l'inventaire"
}, {
  f: 'Zones',
  sigle: 'FVG',
  nom: 'Fair Value Gap',
  fr: 'déséquilibre de prix',
  def: "Écart entre trois bougies, laissé quand le prix bouge trop vite : le marché revient souvent le combler.",
  ou: "Règle R3 · section « imbalances » de l'inventaire"
}, {
  f: 'Zones',
  sigle: 'Breaker',
  nom: 'Breaker block',
  fr: 'bloc cassé',
  def: "Order block cassé par la clôture : la zone change de camp (support devenu résistance).",
  ou: "Section « breakers » du panneau Fibonacci et de l'inventaire"
}, {
  f: 'Zones',
  sigle: 'EQH / EQL',
  nom: 'Equal Highs / Equal Lows',
  fr: 'sommets / creux égaux',
  def: "Deux sommets (ou creux) au même niveau : les stops s'y accumulent, le prix vient les chercher.",
  ou: "Section « liquidité » de l'inventaire · règle R1"
}, {
  f: 'Zones',
  sigle: 'Liquidity',
  nom: 'Liquidity pool',
  fr: 'amas de liquidité',
  def: "Niveau où se trouvent les ordres stop (au-dessus des sommets, sous les creux). Le prix y est attiré.",
  ou: "Section « liquidité » de l'inventaire"
}, {
  f: 'Prix',
  sigle: 'Premium',
  nom: 'Premium',
  fr: 'zone haute du range',
  def: "Prix au-dessus de l'équilibre (50 %) du range : on privilégie la VENTE.",
  ou: "Règle R4 · panneau « Structure calculée »"
}, {
  f: 'Prix',
  sigle: 'Discount',
  nom: 'Discount',
  fr: 'zone basse du range',
  def: "Prix sous l'équilibre (50 %) du range : on privilégie l'ACHAT.",
  ou: "Règle R4 · panneau « Structure calculée »"
}, {
  f: 'Prix',
  sigle: 'OTE',
  nom: 'Optimal Trade Entry',
  fr: 'zone d’entrée optimale',
  def: "Retracement entre 0,618 et 0,786 du dernier mouvement : la zone d'entrée privilégiée.",
  ou: "Panneau « Fibonacci & périodes de référence »"
}, {
  f: 'Prix',
  sigle: 'PDH / PDL',
  nom: 'Previous Day High / Low',
  fr: 'plus haut / bas de la veille',
  def: "Repères de la séance précédente : souvent pris puis rejoués comme supports ou résistances.",
  ou: "Panneau « Fibonacci & périodes de référence »"
}, {
  f: 'Prix',
  sigle: 'PWH / PWL',
  nom: 'Previous Week High / Low',
  fr: 'plus haut / bas de la semaine passée',
  def: "Mêmes repères, à l'échelle hebdomadaire : le contexte large.",
  ou: "Panneau « Fibonacci & périodes de référence »"
}, {
  f: 'Flux',
  sigle: 'Sweep',
  nom: 'Liquidity sweep',
  fr: 'balayage de liquidité',
  def: "Mèche au-delà d'un niveau puis clôture de l'autre côté : les stops sont pris, pas la tendance poursuivie.",
  ou: "Règle R1 · section « balayages » de l'inventaire"
}, {
  f: 'Flux',
  sigle: 'Displacement',
  nom: 'Displacement',
  fr: 'déplacement',
  def: "Bougie au corps large (au moins 1,5 × ATR) : signature d'une entrée institutionnelle.",
  ou: "Ligne « Déplacements » du panneau « Structure calculée »"
}, {
  f: 'Flux',
  sigle: 'Kill zone',
  nom: 'Kill zone',
  fr: 'plage horaire active',
  def: "Créneaux où la liquidité est prise : Londres 7 h–10 h UTC, New York 12 h–15 h UTC.",
  ou: "Panneau « Structure calculée » (session en cours)"
}, {
  f: 'Risque',
  sigle: 'ATR',
  nom: 'Average True Range',
  fr: 'amplitude moyenne',
  def: "Amplitude moyenne sur 14 bougies. Sert à dimensionner l'invalidation et les objectifs.",
  ou: "Sous le graphique · base du stop réglable par stratégie"
}, {
  f: 'Risque',
  sigle: 'R',
  nom: 'Multiple de risque',
  fr: 'risque initial',
  def: "1 R = la distance entre l'entrée et l'invalidation. Un gain de 2 R vaut deux fois le risque pris.",
  ou: "Colonne RR du journal"
}, {
  f: 'Risque',
  sigle: 'RR',
  nom: 'Risk / Reward',
  fr: 'risque / gain',
  def: "Rapport entre la distance à l'objectif et la distance à l'invalidation, prévu puis réalisé.",
  ou: "Champ « R prévu » de chaque trade du journal"
}, {
  f: 'Moteur',
  sigle: 'Confluence',
  nom: 'Multi-timeframe alignment',
  fr: 'alignement multi-unités',
  def: "Les unités de temps doivent aller dans le même sens, sinon le signal reste « à surveiller ».",
  ou: "Panneau « Alignement des unités de temps »"
}, {
  f: 'Moteur',
  sigle: 'R1..R4',
  nom: 'Les quatre familles de règles',
  fr: 'règles du moteur',
  def: "R1 balayage · R2 rupture de structure · R3 zone réactive · R4 position dans le range. Une confirmation en exige deux.",
  ou: "Sélecteur de stratégie et verdict en direct"
}];
function Termes() {
  const [filtre, setFiltre] = useState('');
  const [famille, setFamille] = useState('Toutes');
  // Termes ajoutés par l'utilisateur : ils complètent le vocabulaire du moteur.
  const [persos, setPersos] = useState([]);
  const [concepts, setConcepts] = useState([]); // base de concepts du moteur (32)
  const [edition, setEdition] = useState(null);
  const [ouvert, setOuvert] = useState(false);
  const [form, setForm] = useState({
    sigle: '',
    nom: '',
    fr: '',
    famille: 'Autre',
    def: '',
    ou: ''
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Deux sources : le lexique personnel (modifiable) et la base de concepts du
  // moteur — celle-la meme qui est injectee dans l'analyse IA avant qu'elle conclue.
  const charger = async () => {
    try {
      const d = await (await api('/termes')).json();
      if (d.success) setPersos(d.termes || []);
    } catch (e) {/* le lexique du moteur reste disponible */}
    try {
      const d = await (await api('/concepts')).json();
      if (d.success) setConcepts(d.concepts || []);
    } catch (e) {/* les termes du moteur restent affiches */}
  };
  useEffect(() => {
    charger();
  }, []);
  const VIDE = {
    sigle: '',
    nom: '',
    fr: '',
    famille: 'Autre',
    def: '',
    ou: ''
  };
  // Familles de la base de concepts, alignees sur celles du lexique.
  const CAT_FAMILLE = {
    structure: 'Structure',
    zones: 'Zones',
    liquidite: 'Liquidité',
    prix: 'Prix',
    temps: 'Temps',
    momentum: 'Momentum',
    base: 'Base',
    gestion: 'Risque'
  };
  // Un sigle deja couvert par le lexique n'est pas repete : on ajoute seulement
  // ce que la base de concepts apporte en plus.
  const siglesCouverts = new Set(LEXIQUE.map(t => String(t.sigle).toLowerCase()));
  const duMoteur = concepts.filter(c => {
    const s = String(c.terme || '').split('—')[0].trim().toLowerCase();
    return s && !siglesCouverts.has(s);
  }).map(c => ({
    f: CAT_FAMILLE[c.categorie] || 'Autre',
    sigle: String(c.terme || '').split('—')[0].trim(),
    nom: String(c.terme || '').split('—')[1] ? String(c.terme).split('—')[1].trim() : String(c.terme || ''),
    fr: '',
    def: c.definition,
    ou: (c.identification || [])[0] || 'injecté dans l\'analyse IA',
    piege: (c.pieges || [])[0] || '',
    moteur: true,
    id: 'mc_' + c.id
  }));
  const tous = [...LEXIQUE, ...duMoteur, ...persos.map(t => ({
    f: t.famille,
    sigle: t.sigle,
    nom: t.nom,
    fr: t.fr,
    def: t.def,
    ou: t.ou || 'terme ajouté par vous',
    id: t.id,
    perso: true
  }))];
  const familles = ['Toutes', ...new Set(tous.map(t => t.f))];
  const liste = tous.filter(t => (famille === 'Toutes' || t.f === famille) && (!filtre.trim() || `${t.sigle} ${t.nom} ${t.fr} ${t.def}`.toLowerCase().includes(filtre.toLowerCase())));
  const enregistrer = async () => {
    if (!form.sigle.trim() || !form.nom.trim()) {
      setErr('Le sigle et le nom complet sont requis');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const r = await api(edition && edition.id ? '/termes/' + edition.id : '/termes', {
        method: edition && edition.id ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(form)
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Enregistrement refusé');
      setEdition(null);
      setForm(VIDE);
      setOuvert(false);
      await charger();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const supprimer = async id => {
    try {
      await api('/termes/' + id, {
        method: 'DELETE'
      });
      await charger();
    } catch (e) {}
  };
  const ouvrirEdition = t => {
    setEdition(t);
    setOuvert(true);
    setErr('');
    setForm({
      sigle: t.sigle,
      nom: t.nom,
      fr: t.fr || '',
      famille: t.f || 'Autre',
      def: t.def || '',
      ou: t.ou || ''
    });
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "workspace-page glossary-workspace"
  }, /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement("h2", {
    style: {
      margin: '0 0 6px',
      fontSize: 22
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-graduation-cap",
    style: {
      color: 'var(--info)',
      marginRight: 10
    }
  }), "Termes"), /*#__PURE__*/React.createElement("p", {
    style: {
      color: 'var(--muted)',
      fontSize: 13.5,
      margin: '0 0 16px',
      maxWidth: 760
    }
  }, "Chaque terme indique ce que le moteur calcule r\xE9ellement et o\xF9 le voir. Les ", LEXIQUE.length, " termes du moteur sont \xE9valu\xE9s sur chaque graphique avant l'analyse ; ajoutez les v\xF4tres pour compl\xE9ter ce vocabulaire.")), /*#__PURE__*/React.createElement(Reveal, {
    delay: 60
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 10,
      flexWrap: 'wrap',
      alignItems: 'center',
      marginBottom: 14
    }
  }, /*#__PURE__*/React.createElement("input", {
    className: "fld",
    "aria-label": "Rechercher un terme",
    placeholder: "Rechercher un terme\u2026",
    value: filtre,
    onChange: e => setFiltre(e.target.value),
    style: {
      maxWidth: 260
    }
  }), familles.map(f => /*#__PURE__*/React.createElement("button", {
    key: f,
    "aria-pressed": famille === f,
    onClick: () => setFamille(f),
    className: famille === f ? 'btn sm' : 'btn ghost sm'
  }, f)), /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    style: {
      marginLeft: 'auto'
    },
    onClick: () => {
      setEdition(null);
      setForm(VIDE);
      setErr('');
      setOuvert(o => !o);
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${ouvert ? 'fa-xmark' : 'fa-plus'}`
  }), ouvert ? 'Fermer' : 'Ajouter un terme'))), ouvert && /*#__PURE__*/React.createElement(Reveal, null, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '14px 16px',
      marginBottom: 16,
      display: 'grid',
      gap: 9,
      borderColor: 'rgba(96,165,250,.35)'
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13
    }
  }, edition ? `Modifier « ${edition.sigle} »` : 'Nouveau terme'), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 9,
      gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))'
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "Sigle *"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: form.sigle,
    maxLength: 24,
    onChange: e => setForm(f => ({
      ...f,
      sigle: e.target.value
    })),
    placeholder: "ex. IFVG"
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "Nom complet *"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: form.nom,
    maxLength: 80,
    onChange: e => setForm(f => ({
      ...f,
      nom: e.target.value
    })),
    placeholder: "ex. Inverse Fair Value Gap"
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "Nom fran\xE7ais"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: form.fr,
    maxLength: 60,
    onChange: e => setForm(f => ({
      ...f,
      fr: e.target.value
    })),
    placeholder: "ex. d\xE9s\xE9quilibre invers\xE9"
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "Famille"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Famille de connaissance",
    value: form.famille,
    onChange: e => setForm(f => ({
      ...f,
      famille: e.target.value
    }))
  }, ['Structure', 'Zones', 'Prix', 'Flux', 'Risque', 'Moteur', 'Autre'].map(x => /*#__PURE__*/React.createElement("option", {
    key: x,
    value: x
  }, x))))), /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "D\xE9finition"), /*#__PURE__*/React.createElement("textarea", {
    className: "fld",
    rows: 3,
    value: form.def,
    maxLength: 600,
    onChange: e => setForm(f => ({
      ...f,
      def: e.target.value
    })),
    placeholder: "Ce que ce terme signifie, et comment le reconna\xEEtre sur un graphique."
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      marginBottom: 3
    }
  }, "O\xF9 le voir dans l'application"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: form.ou,
    maxLength: 200,
    onChange: e => setForm(f => ({
      ...f,
      ou: e.target.value
    })),
    placeholder: "ex. zone rep\xE9r\xE9e \xE0 la main sur le graphique"
  })), err && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--bad)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-exclamation",
    style: {
      marginRight: 6
    }
  }), err), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    onClick: enregistrer,
    disabled: busy
  }, busy ? '…' : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-check"
  }), " ", edition ? 'Enregistrer' : 'Ajouter')), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => {
      setOuvert(false);
      setEdition(null);
      setForm(VIDE);
      setErr('');
    }
  }, "Annuler")))), /*#__PURE__*/React.createElement("p", {
    className: "workspace-muted",
    role: "status"
  }, liste.length, " terme(s) sur ", tous.length), /*#__PURE__*/React.createElement("div", {
    className: "workspace-glossary-grid"
  }, liste.map(t => /*#__PURE__*/React.createElement(Reveal, {
    key: t.id || t.sigle,
    delay: 40
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel glossary-card",
    style: {
      padding: '14px 16px',
      height: '100%'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'baseline',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 15,
      color: 'var(--info)'
    }
  }, t.sigle), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12.5,
      color: 'var(--txt)'
    }
  }, t.nom), /*#__PURE__*/React.createElement("span", {
    className: "tag",
    style: {
      fontSize: 10.5
    }
  }, t.f), t.perso && /*#__PURE__*/React.createElement("span", {
    style: {
      marginLeft: 'auto',
      display: 'flex',
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => ouvrirEdition(t),
    title: "Modifier",
    style: {
      background: 'none',
      border: 'none',
      color: 'var(--info)',
      cursor: 'pointer',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-pen"
  })), /*#__PURE__*/React.createElement("button", {
    onClick: () => supprimer(t.id),
    title: "Supprimer",
    style: {
      background: 'none',
      border: 'none',
      color: 'var(--bad)',
      cursor: 'pointer',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-trash"
  })))), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--dim)',
      margin: '3px 0 7px'
    }
  }, t.fr), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '0 0 8px',
      fontSize: 13,
      color: 'var(--muted)',
      lineHeight: 1.6
    }
  }, t.def), t.piege && /*#__PURE__*/React.createElement("p", {
    className: "workspace-glossary-warning"
  }, /*#__PURE__*/React.createElement("b", null, "Point de vigilance :"), " ", t.piege), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11.5,
      color: t.perso ? 'var(--info)' : 'var(--ok)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${t.perso ? 'fa-user' : 'fa-location-dot'}`,
    style: {
      marginRight: 5
    }
  }), t.ou))))), !liste.length && /*#__PURE__*/React.createElement("p", {
    style: {
      color: 'var(--dim)',
      fontSize: 13
    }
  }, "Aucun terme ne correspond \xE0 \xAB ", filtre, " \xBB."));
}

/* ══════════════ DASHBOARD ══════════════ */

/* Outils : donne une page aux modules backend orphelins (calendrier,
   volume, corrélations, COT, taux, patterns, ML, order flow, anomalies,
   comptes, exports, backtest). Chaque panneau charge à la demande. */
const OUTILS_GET = [{
  id: 'dashboard',
  label: 'Tableau de bord',
  icon: 'fa-gauge-high',
  url: '/dashboard'
}, {
  id: 'volume-profile',
  label: 'Volume Profile',
  icon: 'fa-chart-column',
  url: '/volume-profile',
  params: ['symbol', 'tf']
}, {
  id: 'currency-strength',
  label: 'Force devises',
  icon: 'fa-money-bill-trend-up',
  url: '/currency-strength'
}, {
  id: 'london-breakout',
  label: 'London Breakout',
  icon: 'fa-arrow-right-from-bracket',
  url: '/london-breakout',
  params: ['symbol', 'tf']
}, {
  id: 'divergences',
  label: 'Divergences',
  icon: 'fa-code-branch',
  url: '/divergences',
  params: ['symbol', 'tf']
}, {
  id: 'dynamic-risk',
  label: 'Risque dynamique',
  icon: 'fa-sliders',
  url: '/dynamic-risk',
  params: ['symbol', 'tf']
}, {
  id: 'cot',
  label: 'COT Report',
  icon: 'fa-building-columns',
  url: '/cot',
  params: ['symbol']
}, {
  id: 'interest-rates',
  label: 'Taux d’intérêt',
  icon: 'fa-percent',
  url: '/interest-rates'
}, {
  id: 'patterns',
  label: 'Patterns',
  icon: 'fa-shapes',
  url: '/patterns',
  params: ['symbol', 'tf']
}, {
  id: 'signal-scoring',
  label: 'Score ML',
  icon: 'fa-brain',
  url: '/signal-scoring'
}, {
  id: 'order-flow',
  label: 'Order Flow',
  icon: 'fa-arrow-right-arrow-left',
  url: '/order-flow',
  params: ['symbol', 'tf']
}, {
  id: 'anomalies',
  label: 'Anomalies',
  icon: 'fa-triangle-exclamation',
  url: '/anomalies',
  params: ['symbol', 'tf']
},
// Analyse complète : rejoue le moteur sur tout l'historique et rend un tableau
// par famille de concepts ou par stratégie — avec DSR, PBO et hors échantillon.
{
  id: 'analyse-concepts',
  label: 'Tous les concepts',
  icon: 'fa-layer-group',
  url: '/analyse',
  params: ['symbol', 'tf'],
  group: 'concept'
}, {
  id: 'analyse-strategies',
  label: 'Toutes les stratégies',
  icon: 'fa-sitemap',
  url: '/analyse',
  params: ['symbol', 'tf'],
  group: 'strategie'
}];

/* ══════════════ SYSTÈME : MODÈLE + RISQUE ══════════════
   Deux choses que l'écran ne montrait nulle part, et sans lesquelles le produit
   reste une liste de signaux : ce que le MODÈLE attend de chaque trade (et s'il
   tient parole), et ce que le COMPTE risque vraiment (taille, exposition,
   plafonds). Un système de trading qui cache ses deux chiffres n'en est pas un. */
function OperationsCenter({
  notificationsOnly = false
}) {
  const h = React.createElement;
  const [tab, setTab] = useState(notificationsOnly ? 'notifications' : 'health');
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [note, setNote] = useState(''),
    [type, setType] = useState('correction_humaine'),
    [days, setDays] = useState(1);
  const [pending, setPending] = useState(null),
    [review, setReview] = useState(null),
    [notice, setNotice] = useState('');
  const seq = useRef(0);
  const paths = {
    health: '/system/operations',
    notifications: '/notifications/scheduled',
    memory: '/memoire/souvenirs',
    skills: '/skills',
    learning: '/apprentissage/candidats',
    telemetry: '/system/metrics'
  };
  const load = async (key = tab) => {
    const token = ++seq.current;
    setBusy(true);
    setError('');
    setData(null);
    try {
      const r = await api(paths[key]);
      const d = await r.json();
      if (token !== seq.current) return;
      if (!r.ok || d.success === false) {
        if (key === 'notifications' && typeof d.ready === 'boolean') setData(d);
        throw Error(d.error || d.lastError || 'Service indisponible');
      }
      setData(d);
    } catch (e) {
      if (token === seq.current) setError(e.message);
    } finally {
      if (token === seq.current) setBusy(false);
    }
  };
  useEffect(() => {
    setReview(null);
    setPending(null);
    setNotice('');
    load(tab);
    return () => {
      seq.current++;
    };
  }, [tab]);
  const add = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        type,
        contenu: note,
        portee: 'globale',
        ttlMs: type === 'fait_temporaire' ? Number(days) * 86400000 : null
      };
      const r = await lireJsonApi(await api('/memoire/souvenirs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      }), 'Enregistrement');
      setNote('');
      setNotice('Note enregistrée : ' + r.id + ' · ' + r.stockage);
      await load();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const deactivate = async id => {
    setBusy(true);
    setError('');
    try {
      await lireJsonApi(await api('/memoire/souvenirs/' + encodeURIComponent(id), {
        method: 'DELETE'
      }), 'Désactivation');
      setPending(null);
      setNotice('Note désactivée.');
      await load();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const inspect = async id => {
    setBusy(true);
    setError('');
    setReview(null);
    try {
      setReview(await lireJsonApi(await api('/skills/' + encodeURIComponent(id) + '/review'), 'Examen du skill'));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const tabs = [['health', 'État système'], ['telemetry', 'Télémétrie V2'], ['memory', 'Mémoire'], ['skills', 'Compétences'], ['learning', 'Apprentissage'], ['notifications', 'Notifications']];
  const statuses = {
    observed: 'Observé',
    unavailable: 'Indisponible',
    degraded: 'Dégradé',
    stale: 'Périmé',
    market_closed: 'Fermeture attendue',
    not_checked: 'Non vérifié',
    pending: 'En attente',
    sending: 'Envoi',
    sent: 'Confirmé',
    failed: 'Échec',
    uncertain: 'Incertain',
    expired: 'Expiré'
  };
  const dt = v => v && Number.isFinite(new Date(v).getTime()) ? new Date(v).toLocaleString() : '—';
  const val = v => v === null || v === undefined ? '—' : String(v);
  const scannerDetail = c => {
    const d = window.ScanDiagnosticPresentation?.normalize(c.diagnosticsScan);
    if (!d) return c.error || '—';
    return h('div', {
      'aria-label': 'Bilan du scanner automatique'
    }, h('div', null, 'Planificateur · ' + d.total + ' motif(s) exact(s) · ' + d.incidentsTechniques + ' incident(s) techniques'), ...d.groups.filter(g => g.count > 0).map(g => h('div', {
      key: g.key
    }, g.label + ' : ' + g.count)), h('div', {
      className: 'research-muted'
    }, 'Observation uniquement. Aucune publication ni ordre.'), c.lastAttemptAt && h('small', null, 'Dernière tentative : ' + dt(c.lastAttemptAt)));
  };
  const table = (columns, rows) => h('div', {
    className: 'research-table-wrap'
  }, h('table', {
    className: 'research-table'
  }, h('thead', null, h('tr', null, ...columns.map(c => h('th', {
    key: c
  }, c)))), h('tbody', null, ...rows.map((row, i) => h('tr', {
    key: i
  }, ...row.map((c, j) => h('td', {
    key: j
  }, c)))))));
  return h('section', {
    className: 'panel operations-center',
    'aria-label': notificationsOnly ? 'Centre de notifications' : 'Pilotage de l’agent'
  }, h('div', {
    className: 'research-head'
  }, h('div', null, h('div', {
    className: 'research-eyebrow'
  }, notificationsOnly ? 'LIVRAISON' : 'PILOTAGE'), h('h2', null, notificationsOnly ? 'Centre de notifications' : 'Centre opérationnel'), h('p', null, 'États issus du serveur · aucune exécution courtier.')), h('button', {
    className: 'btn sm',
    disabled: busy,
    onClick: () => load()
  }, busy ? 'Chargement…' : 'Actualiser')), !notificationsOnly && h('div', {
    className: 'operations-tabs'
  }, ...tabs.map(([k, l]) => h('button', {
    type: 'button',
    className: 'strategy-filter' + (tab === k ? ' selected' : ''),
    key: k,
    disabled: busy,
    'aria-pressed': tab === k,
    onClick: () => setTab(k)
  }, l))), error && h('p', {
    role: 'alert',
    className: 'research-error'
  }, error), notice && h('p', {
    role: 'status',
    className: 'research-muted'
  }, notice), tab === 'health' && data && h('div', null, h('p', {
    className: 'research-muted'
  }, 'Mesure locale du ' + dt(data.at) + ' · livraison externe non vérifiée'), table(['Service', 'État', 'Dernière activité', 'Détail'], (data.checks || []).map(c => [c.name, statuses[c.state] || c.state, dt(c.lastRun), c.name === 'Scanner' ? scannerDetail(c) : c.coverage ? h('div', null, h('div', null, c.coverage.marchesSelectionnes + ' marché(s) surveillé(s) sur ' + c.coverage.marchesActifs + ' actif(s)'), h('div', null, c.coverage.ciblesEvaluees + '/' + c.coverage.ciblesDuLot + ' cible(s) évaluée(s) · ' + c.coverage.tentatives + ' lecture(s) · ' + c.coverage.ciblesPlanifiees + ' cible(s) au plan'), c.coverage.fermeturesAttendues > 0 && h('div', null, c.coverage.fermeturesAttendues + ' fermeture(s) attendue(s), horaire indicatif'), h('div', null, 'Dernière évaluation : ' + dt(c.lastSuccessfulEvaluation)), c.error && h('div', null, c.error)) : c.error || '—']))), tab === 'notifications' && data && h('div', null, h('p', {
    className: 'research-muted'
  }, 'File Telegram programmée · dernière activité ' + dt(data.lastRun)), h('div', {
    className: 'research-metrics'
  }, ...(data.summary || []).map(s => h('div', {
    key: s.state
  }, h('small', null, statuses[s.state] || s.state), h('strong', null, s.count)))), (data.recent || []).length ? table(['Événement', 'État', 'Tentatives', 'Création', 'Erreur'], data.recent.map(r => [r.id, statuses[r.state] || r.state, val(r.attempts), dt(r.created_at), r.last_error || '—'])) : h('p', null, 'Aucun événement enregistré.'), h('p', {
    className: 'research-muted'
  }, 'Un envoi incertain n’est pas automatiquement répété. Ce tableau ne confirme pas la réception sur le téléphone.')), tab === 'memory' && h('div', {
    className: 'operations-stack'
  }, h('p', {
    className: 'research-muted'
  }, 'Notes non exécutables. Les règles de trading permanentes restent gérées séparément.'), h('label', null, 'Type de note', h('select', {
    className: 'fld',
    value: type,
    disabled: busy,
    onChange: e => setType(e.target.value)
  }, h('option', {
    value: 'correction_humaine'
  }, 'Correction humaine'), h('option', {
    value: 'fait_temporaire'
  }, 'Fait temporaire'))), type === 'fait_temporaire' && h('label', null, 'Durée en jours', h('input', {
    className: 'fld',
    type: 'number',
    min: 1,
    max: 30,
    value: days,
    disabled: busy,
    onChange: e => setDays(e.target.value)
  })), h('label', null, 'Contenu', h('textarea', {
    className: 'fld',
    rows: 3,
    maxLength: 8000,
    value: note,
    disabled: busy,
    onChange: e => setNote(e.target.value)
  })), h('button', {
    type: 'button',
    className: 'btn sm',
    disabled: busy || !note.trim() || type === 'fait_temporaire' && (!Number.isInteger(Number(days)) || Number(days) < 1 || Number(days) > 30),
    onClick: add
  }, 'Enregistrer la note')), tab === 'skills' && data && h('div', {
    className: 'operations-stack'
  }, h('p', {
    className: 'research-muted'
  }, 'Les compétences générées sont déclaratives. Leur activation reste soumise au mécanisme de confirmation existant.'), ...(data.items || []).map(s => h('article', {
    key: s.id,
    className: 'operations-item'
  }, h('div', {
    className: 'broker-title'
  }, h('strong', null, s.nom), h('span', null, s.actif ? 'Actif' : 'Inactif')), h('p', null, s.description), h('small', null, 'v' + s.version + ' · ' + (s.declaratif ? 'Déclaratif' : 'Natif')), h('button', {
    className: 'btn ghost sm',
    disabled: busy,
    onClick: () => inspect(s.id)
  }, 'Examiner'))), review && h('article', {
    className: 'operations-item'
  }, h('h3', null, 'Examen · ' + review.id), h('p', null, review.raison || (review.tests ? review.tests.passed + '/' + review.tests.total + ' exemples réussis' : 'Aucun exemple déclaré')), review.fingerprint && h('small', null, 'Empreinte : ' + review.fingerprint), review.specification && h('pre', {
    className: 'operations-code'
  }, JSON.stringify(review.specification, null, 2)), h('p', {
    className: 'research-muted'
  }, 'Réussir des exemples ne prouve pas une rentabilité ni une validation indépendante.'))), tab === 'learning' && data && h('div', null, h('p', {
    className: 'research-muted'
  }, 'Promotion automatique désactivée · ' + data.total + ' proposition(s)'), table(['Paramètre', 'Référence', 'Candidat', 'Statut', 'Date'], (data.items || []).map(c => [c.parametre, val(c.baselineValue), val(c.valeur), c.statut, dt(c.decide_at)]))), tab === 'telemetry' && data && h('div', {
    className: 'operations-stack'
  }, h('p', {
    className: 'research-muted'
  }, 'Télémétrie V2 (/api/system/metrics) · mesure du ' + dt(data.at)), h('div', {
    className: 'research-metrics'
  }, h('div', null, h('small', null, 'Uptime API'), h('strong', null, val(data.uptime) + ' s')), h('div', null, h('small', null, 'File persistante'), h('strong', null, data.jobQueueReady ? 'Prête' : 'Indisponible')), h('div', null, h('small', null, 'Worker fencing'), h('strong', null, data.workerReady ? 'Actif' : 'Arrêté')), h('div', null, h('small', null, 'Latence P95'), h('strong', null, val(data.latency?.p95Ms ?? data.latency?.p95 ?? '—') + ' ms'))), data.latency && h('article', {
    className: 'operations-item'
  }, h('strong', null, 'Latence HTTP (P50 / P95 / P99)'), h('pre', {
    className: 'operations-code'
  }, JSON.stringify(data.latency, null, 2))), data.aiModels && h('article', {
    className: 'operations-item'
  }, h('strong', null, 'AI Model Registry & Circuit Breakers'), h('pre', {
    className: 'operations-code'
  }, JSON.stringify(data.aiModels, null, 2))), data.jobQueue && h('article', {
    className: 'operations-item'
  }, h('strong', null, 'État de la file persistante'), h('pre', {
    className: 'operations-code'
  }, JSON.stringify(data.jobQueue, null, 2)))));
}
function Systeme() {
  const [modele, setModele] = useState(null);
  const [risque, setRisque] = useState(null);
  const [erreur, setErreur] = useState('');
  const [chargement, setChargement] = useState(true);
  const charger = async () => {
    setChargement(true);
    setErreur('');
    try {
      const [m, r] = await Promise.all([api('/modele'), api('/risque')]);
      const dm = await m.json().catch(() => ({}));
      const dr = await r.json().catch(() => ({}));
      if (dm?.success === false) throw new Error(dm.error || 'modèle indisponible');
      setModele(dm?.success ? dm : null);
      setRisque(dr?.success ? dr : null);
      if (!dm?.success && !dr?.success) throw new Error(dm?.error || dr?.error || 'réponse vide');
    } catch (e) {
      setErreur(e.message);
    } finally {
      setChargement(false);
    }
  };
  useEffect(() => {
    charger();
  }, []);
  const bloc = (titre, icone, children) => /*#__PURE__*/React.createElement("div", {
    className: "panel system-card",
    style: {
      padding: '14px 16px',
      marginBottom: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 9,
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${icone}`,
    style: {
      color: '#60a5fa'
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13,
      color: '#fff'
    }
  }, titre)), children);
  const ligne = (label, valeur, teinte) => /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
      padding: '4px 0',
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, label), /*#__PURE__*/React.createElement("span", {
    style: {
      color: teinte || 'var(--txt)',
      fontWeight: 600
    }
  }, valeur));
  if (chargement) return /*#__PURE__*/React.createElement("div", {
    style: {
      padding: 20,
      color: 'var(--muted)'
    }
  }, "Chargement de l'\xE9tat du syst\xE8me\u2026");
  if (erreur) return /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 16
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: '#f87171',
      fontSize: 13,
      marginBottom: 8
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 8
    }
  }), erreur), /*#__PURE__*/React.createElement("button", {
    className: "btn-ghost",
    onClick: charger,
    style: {
      fontSize: 12
    }
  }, "R\xE9essayer"));
  const m = modele?.modele || {};
  const cal = modele?.calibration;
  const et = risque?.etat || {};
  const pl = et.plafonds || {};
  const sim = risque?.simulation || {};
  return /*#__PURE__*/React.createElement("div", {
    className: "system-overview"
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: '12px 16px',
      marginBottom: 14,
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-shield-halved",
    style: {
      color: '#c4b5fd'
    }
  }), /*#__PURE__*/React.createElement("b", {
    style: {
      fontSize: 13,
      color: '#fff'
    }
  }, "Syst\xE8me"), /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: 'rgba(167,139,250,.13)',
      color: '#c4b5fd'
    }
  }, "mod\xE8le v", m.version || '?'), m.marches && /*#__PURE__*/React.createElement("span", {
    className: "badge system-market-list",
    style: {
      fontSize: 10,
      background: 'rgba(96,165,250,.13)',
      color: '#93c5fd'
    }
  }, m.marches.join(' · ')), /*#__PURE__*/React.createElement("span", {
    style: {
      flex: '1 1 auto'
    }
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn-ghost",
    onClick: charger,
    style: {
      fontSize: 11.5
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-rotate",
    style: {
      marginRight: 6
    }
  }), "rafra\xEEchir")), modele && bloc('Modèle — R attendu', 'fa-brain', /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 24,
      flexWrap: 'wrap',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      minWidth: 0,
      flex: '1 1 180px'
    }
  }, ligne('Arbres', m.arbres ?? '—'), ligne('Features mesurées', m.features ?? '—'), ligne('Seuil appliqué', `${modele.seuilApplique} R`), ligne('Seuil du décile', `${modele.seuilTop10} R`)), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: '1 1 180px',
      minWidth: 0,
      fontSize: 11.5,
      color: 'var(--dim)',
      lineHeight: 1.5
    }
  }, "Le mod\xE8le note chaque signal en R attendu, \xE0 partir de 6 mois d'historique. Il ne remplace pas les r\xE8gles : il refuse ce dont l'esp\xE9rance est n\xE9gative et laisse le reste au jugement. Un seuil \xE0 0 ne refuse que le n\xE9gatif ; le d\xE9cile est la s\xE9lection la plus stricte valid\xE9e.")), !cal && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: 'var(--muted)',
      padding: '8px 10px',
      borderRadius: 8,
      background: 'rgba(148,163,184,.05)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-hourglass-half",
    style: {
      marginRight: 7
    }
  }), "Pas encore assez de trades not\xE9s pour mesurer la calibration (20 minimum). C'est normal au d\xE9marrage : la promesse du mod\xE8le se v\xE9rifie sur les trades tranch\xE9s, pas sur son pass\xE9 d'entra\xEEnement."), cal && /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      marginBottom: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      fontSize: 10,
      background: cal.monotone ? 'rgba(34,211,138,.14)' : 'rgba(242,84,91,.14)',
      color: cal.monotone ? '#34d399' : '#f87171'
    }
  }, cal.monotone ? 'le modèle trie' : 'le modèle ne trie plus'), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--muted)'
    }
  }, cal.trades, " trade(s) not\xE9(s) \xB7 biais moyen ", cal.biaisMoyen, " R")), /*#__PURE__*/React.createElement("div", {
    style: {
      overflowX: 'auto'
    }
  }, /*#__PURE__*/React.createElement("table", {
    style: {
      width: '100%',
      borderCollapse: 'collapse',
      fontSize: 11.5
    }
  }, /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", {
    style: {
      color: 'var(--dim)',
      textAlign: 'left'
    }
  }, /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px',
      fontWeight: 500
    }
  }, "tranche"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px',
      fontWeight: 500
    }
  }, "n"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px',
      fontWeight: 500
    }
  }, "R annonc\xE9"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px',
      fontWeight: 500
    }
  }, "R r\xE9el"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px',
      fontWeight: 500
    }
  }, "biais"), /*#__PURE__*/React.createElement("th", {
    style: {
      padding: '4px 8px',
      fontWeight: 500
    }
  }, "r\xE9ussite"))), /*#__PURE__*/React.createElement("tbody", null, cal.tranches.map(t => /*#__PURE__*/React.createElement("tr", {
    key: t.rang,
    style: {
      borderTop: '1px solid rgba(148,163,184,.12)'
    }
  }, /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '4px 8px',
      color: 'var(--muted)'
    }
  }, t.rang), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '4px 8px'
    }
  }, t.n), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '4px 8px',
      color: '#93c5fd'
    }
  }, t.rAttenduMoyen), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '4px 8px',
      color: t.rReelMoyen >= 0 ? '#34d399' : '#f87171'
    }
  }, t.rReelMoyen), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '4px 8px',
      color: 'var(--dim)'
    }
  }, t.biais), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: '4px 8px',
      color: 'var(--dim)'
    }
  }, t.tauxReussite ?? '—', " %")))))), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      marginTop: 6
    }
  }, cal.lecture)))), risque && bloc('Risque — compte simulé', 'fa-scale-balanced', /*#__PURE__*/React.createElement("div", null, et.positionsOuvertes > (pl.maxSimultanes || 0) && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      color: '#fbbf24',
      padding: '8px 10px',
      borderRadius: 8,
      background: 'rgba(245,158,11,.08)',
      border: '1px solid rgba(245,158,11,.25)',
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-lock",
    style: {
      marginRight: 7
    }
  }), "Livre au-del\xE0 du plafond : ", et.positionsOuvertes, " positions ouvertes pour", ' ', pl.maxSimultanes, " autoris\xE9es. ", /*#__PURE__*/React.createElement("b", null, "Toute nouvelle prise est bloqu\xE9e"), ' ', "jusqu'\xE0 ce que des positions se cl\xF4turent (60 bougies maximum). C'est le garde-fou qui fonctionne, pas une panne."), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 26,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      minWidth: 0,
      flex: '1 1 180px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      marginBottom: 2
    }
  }, "Performance simul\xE9e \u2014 plafonds appliqu\xE9s"), ligne('Capital', `${sim.capital} (${sim.gainPct >= 0 ? '+' : ''}${sim.gainPct} %)`, sim.gainPct >= 0 ? '#34d399' : '#f87171'), ligne('Drawdown max', `${sim.drawdownPct} %`, '#fbbf24'), ligne('Trades pris', `${sim.prises} / ${sim.tradesJournal}`), ligne('Refusés par les plafonds', sim.refusees, '#fbbf24')), /*#__PURE__*/React.createElement("div", {
    style: {
      minWidth: 0,
      flex: '1 1 180px'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      color: 'var(--dim)',
      marginBottom: 2
    }
  }, "Livre courant \u2014 maintenant"), ligne('Positions ouvertes', `${et.positionsOuvertes ?? 0} / ${pl.maxSimultanes ?? '—'}`), ligne('Risque engagé', `${et.risqueEngage} (${et.risqueEngagePct} %)`), ligne('Exposition', `${et.expositionTotale} · levier ${et.levier}×`), ligne('Perte du jour', `${et.perteJourPct} %`, et.perteJourPct >= (pl.maxPerteJourPct || 0) ? '#f87171' : 'var(--txt)')), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: '1 1 180px',
      minWidth: 0,
      fontSize: 11.5,
      color: 'var(--dim)',
      lineHeight: 1.5
    }
  }, "La taille se d\xE9duit du risque, pas l'inverse : un stop large donne une petite position. Les plafonds (perte du jour, positions simultan\xE9es, risque par march\xE9, levier) bloquent AVANT la prise, avec le chiffre qui explique le refus. Aucun ordre n'est pass\xE9 : c'est la simulation de ce que le journal aurait donn\xE9.", sim.naif && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8,
      color: '#fbbf24'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-info",
    style: {
      marginRight: 6
    }
  }), "Sans plafonds, le m\xEAme journal afficherait ", sim.naif.gainPct >= 0 ? '+' : '', sim.naif.gainPct, " % \u2014 ce chiffre n'est pas atteignable : il compte des trades que le compte n'aurait pas pris."))), et.risqueParMarche && Object.keys(et.risqueParMarche).length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 11.5
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--dim)',
      marginBottom: 4
    }
  }, "Risque engag\xE9 par march\xE9"), Object.entries(et.risqueParMarche).map(([sym, val]) => /*#__PURE__*/React.createElement("div", {
    key: sym,
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      padding: '3px 0',
      borderTop: '1px solid rgba(148,163,184,.1)'
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)'
    }
  }, sym), /*#__PURE__*/React.createElement("span", null, val)))))));
}
function Outils() {
  const [outil, setOutil] = useState(OUTILS_GET[0].id);
  const [symbol, setSymbol] = useState('BTCUSDT');
  // Filtre de sources de l'analyse : « toutes », « motifs » ou « motifs-structure ».
  const [sourcesOutil, setSourcesOutil] = useState('toutes');
  // Filtre de tendance : mesuré ×3,8 sur NQ (+6,49 % → +24,59 % du risque).
  const [filtreTendance, setFiltreTendance] = useState('aucun');
  const [tf, setTf] = useState('1h');
  const [data, setData] = useState(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState('');
  const [comptes, setComptes] = useState([]);
  const [nomCompte, setNomCompte] = useState('');
  const [capitalCompte, setCapitalCompte] = useState('10000');
  // Réglages mesurés : chaque préréglage annonce son rendement et son drawdown.
  const [presets, setPresets] = useState([]);
  const [presetChoisi, setPresetChoisi] = useState(null);
  const [messagePreset, setMessagePreset] = useState('');
  useEffect(() => {
    let vivant = true;
    (async () => {
      try {
        const r = await api('/risque/presets');
        const d = await r.json().catch(() => ({}));
        if (vivant && d && d.presets) setPresets(d.presets);
      } catch {}
    })();
    return () => {
      vivant = false;
    };
  }, []);
  const appliquerPreset = async nom => {
    try {
      setMessagePreset('Application…');
      const r = await api('/risque/preset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          nom
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || 'HTTP ' + r.status);
      setPresetChoisi(d);
      setMessagePreset(`Appliqué : ${d.titre} — ${d.configuration.risquePct} % par trade · ` + `${d.configuration.maxSimultanes} positions`);
    } catch (e) {
      setMessagePreset('Échec : ' + e.message);
    }
  };
  const chargerComptes = async () => {
    try {
      const r = await api('/accounts');
      const d = await r.json();
      if (d?.success) setComptes(d.comptes || d.accounts || []);
    } catch {}
  };
  useEffect(() => {
    chargerComptes();
  }, []);
  const appeler = async (url, options) => {
    setChargement(true);
    setErreur('');
    setData(null);
    try {
      const r = await api(url, options);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || 'HTTP ' + r.status);
      setData(d);
    } catch (e) {
      setErreur(e.message);
    } finally {
      setChargement(false);
    }
  };
  const charger = async () => {
    const o = OUTILS_GET.find(x => x.id === outil);
    if (!o) return;
    const q = new URLSearchParams();
    if ((o.params || []).includes('symbol')) q.set('symbol', symbol);
    if ((o.params || []).includes('tf')) q.set('tf', tf);
    // L'analyse coûte cher (tout l'historique) : on borne et on le dit.
    if (o.group) {
      q.set('group', o.group);
      q.set('bougies', '2500');
      q.set('pas', '4');
      if (sourcesOutil !== 'toutes') {
        q.set('sources', sourcesOutil === 'motifs-structure' ? 'motif,structure' : 'motif');
      }
      if (filtreTendance === 'tendance') q.set('regime', '1');
    }
    appeler(o.url + (q.toString() ? '?' + q.toString() : ''));
  };
  const lancerBacktest = () => appeler('/backtest', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      symbol,
      tf,
      riskPct: 1,
      initialCapital: 10000
    })
  });
  const creerCompte = async () => {
    if (!nomCompte.trim()) return;
    try {
      const r = await api('/accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          nom: nomCompte.trim(),
          capital: Number(capitalCompte) || 10000
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || 'HTTP ' + r.status);
      setNomCompte('');
      chargerComptes();
    } catch (e) {
      setErreur(e.message);
    }
  };
  const supprimerCompte = async id => {
    try {
      const r = await api(`/accounts/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || 'HTTP ' + r.status);
      chargerComptes();
    } catch (e) {
      setErreur(e.message);
    }
  };
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 10px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-toolbox"
  }), " Modules d'analyse"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      flexWrap: 'wrap',
      alignItems: 'end'
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Module"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Outil \xE0 ex\xE9cuter",
    value: outil,
    onChange: e => {
      setOutil(e.target.value);
      setData(null);
      setErreur('');
    }
  }, OUTILS_GET.map(o => /*#__PURE__*/React.createElement("option", {
    key: o.id,
    value: o.id
  }, o.label)))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Symbole"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    "aria-label": "Symbole analys\xE9",
    value: symbol,
    onChange: e => {
      const v = e.target.value.trim();
      setSymbol(/^(frx|cry|R_|1HZ)/i.test(v) ? v : v.toUpperCase());
    },
    style: {
      width: 130
    }
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Unit\xE9"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Unit\xE9 de temps de l'outil",
    value: tf,
    onChange: e => setTf(e.target.value)
  }, ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '1d'].map(t => /*#__PURE__*/React.createElement("option", {
    key: t,
    value: t
  }, t)))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Sources"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Sources de signaux analys\xE9es",
    value: sourcesOutil,
    onChange: e => setSourcesOutil(e.target.value)
  }, /*#__PURE__*/React.createElement("option", {
    value: "toutes"
  }, "Toutes"), /*#__PURE__*/React.createElement("option", {
    value: "motifs"
  }, "Sans les strat\xE9gies"), /*#__PURE__*/React.createElement("option", {
    value: "motifs-structure"
  }, "Motifs + structure"))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Tendance"), /*#__PURE__*/React.createElement("select", {
    className: "fld",
    "aria-label": "Filtre de tendance",
    value: filtreTendance,
    onChange: e => setFiltreTendance(e.target.value)
  }, /*#__PURE__*/React.createElement("option", {
    value: "aucun"
  }, "Aucun filtre"), /*#__PURE__*/React.createElement("option", {
    value: "tendance"
  }, "Suivre la tendance"))), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    onClick: charger,
    disabled: chargement
  }, chargement ? 'Chargement…' : 'Charger'), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    onClick: lancerBacktest,
    disabled: chargement
  }, "Backtest")), erreur && /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--bad)',
      marginTop: 10,
      fontSize: 13
    }
  }, erreur), data && Array.isArray(data.lignes) && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 14,
      flexWrap: 'wrap',
      alignItems: 'baseline',
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("b", {
    style: {
      color: 'var(--txt)'
    }
  }, data.symbol), " ", data.tf), /*#__PURE__*/React.createElement("span", null, data.bougies, " bougies \xB7 ", data.trades, " trades"), /*#__PURE__*/React.createElement("span", null, data.lignes.length, " famille(s)"), /*#__PURE__*/React.createElement("span", null, "esp\xE9rance ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: data.esperance >= 0 ? 'var(--ok)' : 'var(--bad)'
    }
  }, data.esperance >= 0 ? '+' : '', data.esperance, " R")), /*#__PURE__*/React.createElement("span", null, "total ", /*#__PURE__*/React.createElement("b", null, data.totalR, " R")), /*#__PURE__*/React.createElement("span", null, "PBO ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: data.pbo > 0.5 ? 'var(--bad)' : 'var(--ok)'
    }
  }, data.pbo === null ? 'n/a' : (data.pbo * 100).toFixed(1) + ' %')), /*#__PURE__*/React.createElement("span", null, "essais ", data.essais), data.frais && data.frais.prudent && /*#__PURE__*/React.createElement("span", {
    style: {
      color: '#fbbf24'
    }
  }, "frais inclus : spread ", data.frais.spread, " + glissement ", data.frais.glissement), data.parSource && Object.entries(data.parSource).map(([src, v]) => /*#__PURE__*/React.createElement("span", {
    key: src,
    style: {
      color: v.r / v.total >= 0 ? 'var(--ok)' : 'var(--bad)'
    }
  }, src, " ", (v.r / v.total).toFixed(3), " R sur ", v.total)), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, data.source)), data.synthetique && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8,
      fontSize: 11.5,
      padding: '7px 10px',
      borderRadius: 7,
      background: 'rgba(239,68,68,.08)',
      border: '1px solid rgba(239,68,68,.35)',
      color: '#fca5a5'
    }
  }, /*#__PURE__*/React.createElement("b", null, "Instrument synth\xE9tique."), " ", data.avertissement), /*#__PURE__*/React.createElement("div", {
    tabIndex: 0,
    role: "region",
    "aria-label": "Analyse par famille",
    style: {
      marginTop: 10,
      maxHeight: 420,
      overflow: 'auto'
    }
  }, /*#__PURE__*/React.createElement("table", {
    style: {
      width: '100%',
      borderCollapse: 'collapse',
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", {
    style: {
      color: 'var(--muted)',
      textAlign: 'right'
    }
  }, /*#__PURE__*/React.createElement("th", {
    style: {
      textAlign: 'left',
      padding: '6px 8px'
    }
  }, "Famille"), /*#__PURE__*/React.createElement("th", null, "trades"), /*#__PURE__*/React.createElement("th", null, "total R"), /*#__PURE__*/React.createElement("th", null, "esp\xE9rance"), /*#__PURE__*/React.createElement("th", null, "1re moiti\xE9"), /*#__PURE__*/React.createElement("th", null, "2e moiti\xE9"), /*#__PURE__*/React.createElement("th", null, "Sharpe"), /*#__PURE__*/React.createElement("th", null, "PSR"), /*#__PURE__*/React.createElement("th", null, "survit"))), /*#__PURE__*/React.createElement("tbody", null, data.lignes.map(l => /*#__PURE__*/React.createElement("tr", {
    key: l.nom,
    style: {
      borderTop: '1px solid var(--border)'
    }
  }, /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'left',
      padding: '6px 8px'
    }
  }, l.nom), /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'right'
    }
  }, l.n), /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'right'
    }
  }, l.totalR), /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'right',
      color: l.esperance >= 0 ? 'var(--ok)' : 'var(--bad)'
    }
  }, l.esperance >= 0 ? '+' : '', l.esperance), /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'right',
      color: (l.is ?? 0) >= 0 ? 'var(--muted)' : 'var(--bad)'
    }
  }, l.is ?? '—'), /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'right',
      color: (l.oos ?? 0) >= 0 ? 'var(--muted)' : 'var(--bad)'
    }
  }, l.oos ?? '—'), /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'right'
    }
  }, l.sharpe), /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'right'
    }
  }, l.psr ?? '—'), /*#__PURE__*/React.createElement("td", {
    style: {
      textAlign: 'center'
    }
  }, l.survit ? /*#__PURE__*/React.createElement("span", {
    className: "badge",
    style: {
      background: 'rgba(16,185,129,.15)',
      color: 'var(--ok)'
    }
  }, "oui") : /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, "non"))))))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      marginTop: 10,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("a", {
    className: "btn ghost sm",
    href: `/api/export/analyse.csv?symbol=${encodeURIComponent(data.symbol)}&tf=${data.tf}&group=${data.group}&bougies=2500&pas=4`
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-file-csv"
  }), " CSV de cette analyse"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 11.5,
      color: 'var(--dim)',
      alignSelf: 'center'
    }
  }, "\xAB survit \xBB = PSR au-dessus du seuil de s\xE9lection, donc l'avantage ne s'explique pas par le nombre d'essais. \xAB 1re / 2e moiti\xE9 \xBB = r\xE9gularit\xE9 dans le temps."))), data && data.statut && /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      marginTop: 12,
      padding: 16
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 8px',
      fontSize: 14
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-brain",
    style: {
      marginRight: 8,
      color: '#a78bfa'
    }
  }), "Scoring ML \u2014 ", data.statut === 'entraîné' ? 'modèle entraîné' : 'aucun modèle entraîné'), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 6,
      fontSize: 12.5
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)'
    }
  }, "Trades cl\xF4tur\xE9s : ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#fff'
    }
  }, data.tradesClotures), ' ', "\xB7 minimum requis : ", /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#fff'
    }
  }, data.minimumRequis), ' ', "(5 trades par param\xE8tre \xD7 6)"), data.avertissement && /*#__PURE__*/React.createElement("div", {
    style: {
      color: '#fbbf24',
      padding: '7px 10px',
      borderRadius: 7,
      background: 'rgba(245,158,11,.09)',
      border: '1px solid rgba(245,158,11,.3)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    style: {
      marginRight: 7
    }
  }), data.avertissement), /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)'
    }
  }, "Mesure hors \xE9chantillon :", ' ', data.horsEchantillon && data.horsEchantillon.valide ? /*#__PURE__*/React.createElement("b", {
    style: {
      color: '#6ee7b7'
    }
  }, Math.round(data.horsEchantillon.metrics.accuracy * 100), " % d'exactitude sur ", data.horsEchantillon.test, " trades jamais vus", ' ', "(F1 ", data.horsEchantillon.metrics.f1, ")") : /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, "non calculable \u2014 ", data.horsEchantillon ? data.horsEchantillon.raison : 'données insuffisantes')), data.appliqueAuxDecisions === false && /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--dim)',
      fontSize: 11.5
    }
  }, "Ce score ne pond\xE8re encore aucune d\xE9cision : il est mesur\xE9, pas appliqu\xE9."))), data && !Array.isArray(data.lignes) && /*#__PURE__*/React.createElement("details", {
    className: "workspace-help"
  }, /*#__PURE__*/React.createElement("summary", null, "Donn\xE9es techniques retourn\xE9es par le module (JSON)"), /*#__PURE__*/React.createElement("pre", {
    className: "workspace-raw-data"
  }, JSON.stringify(data, null, 2)))), /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 4px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-sliders"
  }), " R\xE9glages mesur\xE9s"), /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--dim)',
      fontSize: 12,
      marginBottom: 12
    }
  }, "8 indices + or, argent, cuivre, coton, caf\xE9 \xB7 quotidien \xB7 frais et glissement inclus"), presets.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      fontSize: 13
    }
  }, "Chargement\u2026"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 10,
      gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))'
    }
  }, presets.map(p => /*#__PURE__*/React.createElement("div", {
    key: p.nom,
    style: {
      border: '1px solid var(--border)',
      borderRadius: 10,
      padding: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 600,
      fontSize: 13,
      marginBottom: 4
    }
  }, p.titre), /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--dim)',
      fontSize: 12,
      marginBottom: 8
    }
  }, p.mesure), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 6,
      flexWrap: 'wrap',
      alignItems: 'center',
      marginBottom: 8
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "tag"
  }, p.risquePct, " % / trade"), /*#__PURE__*/React.createElement("span", {
    className: "tag"
  }, p.maxSimultanes, " positions"), p.regime && /*#__PURE__*/React.createElement("span", {
    className: "tag"
  }, "filtre de tendance"), p.sources && /*#__PURE__*/React.createElement("span", {
    className: "tag"
  }, p.sources.join(' + '))), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    onClick: () => appliquerPreset(p.nom)
  }, "Appliquer")))), messagePreset && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 12,
      color: messagePreset.startsWith('Échec') ? 'var(--bad)' : 'var(--ok)'
    }
  }, messagePreset), presetChoisi && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 6,
      fontSize: 12,
      color: 'var(--dim)'
    }
  }, "Sources \xE0 passer au backtest : ", /*#__PURE__*/React.createElement("b", null, presetChoisi.sources ? presetChoisi.sources.join(', ') : 'toutes'), ' · ', "filtre de tendance : ", /*#__PURE__*/React.createElement("b", null, presetChoisi.regime ? 'actif' : 'inactif'))), /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 10px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-wallet"
  }), " Comptes"), comptes.length === 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      color: 'var(--muted)',
      fontSize: 13
    }
  }, "Aucun compte."), comptes.map(c => /*#__PURE__*/React.createElement("div", {
    key: c.id,
    style: {
      display: 'flex',
      gap: 8,
      alignItems: 'center',
      padding: '6px 0',
      borderBottom: '1px solid var(--border)'
    }
  }, /*#__PURE__*/React.createElement("strong", null, c.nom), /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--muted)',
      fontSize: 13
    }
  }, c.capital, " ", c.devise || 'USD'), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    onClick: () => supprimerCompte(c.id)
  }, "Supprimer"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      marginTop: 10,
      flexWrap: 'wrap',
      alignItems: 'end'
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Nom"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: nomCompte,
    onChange: e => setNomCompte(e.target.value),
    placeholder: "Compte d\xE9mo"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "lbl"
  }, "Capital"), /*#__PURE__*/React.createElement("input", {
    className: "fld",
    value: capitalCompte,
    onChange: e => setCapitalCompte(e.target.value),
    style: {
      width: 120
    }
  })), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    onClick: creerCompte
  }, "Cr\xE9er"))), /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, /*#__PURE__*/React.createElement("h3", {
    style: {
      margin: '0 0 10px'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-download"
  }), " Exports"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 8,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("a", {
    className: "btn ghost sm",
    href: "/api/export/pdf"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-file-lines"
  }), " Rapport HTML"), /*#__PURE__*/React.createElement("a", {
    className: "btn ghost sm",
    href: "/api/export/csv"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-file-csv"
  }), " Journal CSV (mes trades)"), /*#__PURE__*/React.createElement("a", {
    className: "btn ghost sm",
    href: "/api/export/csv?source=signaux"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-microchip"
  }), " Signaux CSV (moteur)")), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: '10px 0 0',
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, "\xAB Mes trades \xBB = ce que vous avez saisi. \xAB Signaux \xBB = ce que le moteur a d\xE9tect\xE9, avec une ligne par signal et une colonne par mesure (24 colonnes).")));
}

/* ══════════════ PILOTE IA — chat qui pilote le système ══════════════ */
// Une seule page de conversation, avec des bulles, qui exécute réellement les
// commandes du chat-crud : lecture (trades, stratégies, scénarios, paramètres,
// mémoire, apprentissage, état), et écriture (créer, modifier, activer,
// désactiver, supprimer) avec confirmation « oui/non » avant toute action
// destructive. Rien n'est simulé ici : chaque bulle vient de /api/chat.

const PILOTE_RACCOURCIS = [{
  l: "État du système",
  t: "montre l'état du système"
}, {
  l: "Scan marchés",
  t: "Quels marchés surveilles-tu et quel est le dernier scan ?"
}, {
  l: "Broker Deriv",
  t: "Quel est le statut et le solde de mon compte Deriv ?"
}, {
  l: "Impact CPI",
  t: "Est-ce que le calendrier économique CPI bloque le trading ?"
}, {
  l: "Audit Risque",
  t: "Quel est le risque configuré et la taille de lot conseillée ?"
}, {
  l: 'Trades',
  t: 'montre les trades'
}, {
  l: 'Stratégies',
  t: 'montre les stratégies'
}, {
  l: 'Scénarios',
  t: 'montre les scénarios en attente'
}, {
  l: 'Mémoire',
  t: "qu'est-ce que tu sais"
}, {
  l: 'Aide',
  t: 'aide'
}];
const piloteHeure = iso => {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit'
  });
};
function Pilote() {
  const [conversations, setConversations] = useState([]);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [saisie, setSaisie] = useState('');
  const [edition, setEdition] = useState(null);
  const [busy, setBusy] = useState('');
  const [apercu, setApercu] = useState('');
  const [historique, setHistorique] = useState(false);
  const [recherche, setRecherche] = useState('');
  const [erreur, setErreur] = useState('');
  const [confirmationActive, setConfirmationActive] = useState(false);
  const cadreRef = useRef(null),
    filRef = useRef(null),
    champRef = useRef(null),
    historiqueRef = useRef(null),
    editionRef = useRef(null);
  // Recherche de conversation (réconciliation #219 → #220) : filtre local par
  // titre, sensible à la casse près, sans requête serveur — la liste est déjà
  // chargée et reste réactive pendant la saisie.
  const rechercheMinuscule = recherche.trim().toLowerCase();
  const conversationsVisibles = rechercheMinuscule ? conversations.filter(c => String(c.title || '').toLowerCase().includes(rechercheMinuscule)) : conversations;
  const verrou = useRef(false),
    generation = useRef(0),
    activeRef = useRef(null),
    drafts = useRef(new Map());
  const requeteEnCours = useRef(null);
  const base = '/chat/conversations';
  const requete = async (path, method = 'GET', data) => {
    const options = {
      method
    };
    if (data !== undefined) {
      options.headers = {
        'Content-Type': 'application/json'
      };
      options.body = JSON.stringify(data);
    }
    return lireJsonApi(await api(path, options), 'Pilote IA');
  };
  const generer = async (path, method, data) => {
    if (!window.PiloteStream || typeof ReadableStream === 'undefined') return requete(path, method, data);
    const controleur = new AbortController();
    requeteEnCours.current = controleur;
    let longueur = 0;
    try {
      const response = await api(path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'text/event-stream'
        },
        body: JSON.stringify(data),
        signal: controleur.signal
      });
      if (!response.ok || !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) return await lireJsonApi(response, 'Pilote IA');
      return await window.PiloteStream.lire(response, {
        onDelta: texte => {
          longueur += texte.length;
          if (longueur > 65536) throw Error('Réponse en cours trop longue. Vérifie l’historique.');
          if (!controleur.signal.aborted) setApercu(prev => prev + texte);
        },
        onReset: () => {
          longueur = 0;
          if (!controleur.signal.aborted) setApercu('');
        }
      });
    } finally {
      if (requeteEnCours.current === controleur) requeteEnCours.current = null;
      if (!controleur.signal.aborted) setApercu('');
    }
  };
  const url = id => base + '/' + encodeURIComponent(id);
  const ranger = liste => setConversations([...liste].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))));
  const rafraichir = async () => {
    const d = await requete(base);
    if (!Array.isArray(d.conversations)) throw Error('Historique indisponible');
    ranger(d.conversations);
    return d.conversations;
  };
  const appliquer = (d, id) => {
    if (!d.conversation || d.conversation.id !== id || !Array.isArray(d.messages)) throw Error('Conversation indisponible');
    activeRef.current = d.conversation;
    setActive(d.conversation);
    setMessages(d.messages);
    setConfirmationActive(d.confirmation_requise === true);
  };
  const defiler = () => {
    if (filRef.current) filRef.current.scrollTop = filRef.current.scrollHeight;
  };
  const selectionner = async id => {
    if (!id || verrou.current) return;
    const ticket = ++generation.current;
    setBusy('lecture');
    setErreur('');
    try {
      const d = await requete(url(id));
      if (ticket === generation.current) {
        appliquer(d, id);
        setSaisie(drafts.current.get(id) || '');
        setEdition(null);
        setHistorique(false);
      }
    } catch (e) {
      if (ticket === generation.current) setErreur(e.message);
    } finally {
      if (ticket === generation.current) setBusy('');
    }
  };
  const initialiser = async () => {
    if (verrou.current) return;
    const ticket = ++generation.current;
    setBusy('historique');
    setErreur('');
    try {
      const liste = await rafraichir();
      if (ticket !== generation.current) return;
      if (liste[0]?.id) await selectionner(liste[0].id);
    } catch (e) {
      if (ticket === generation.current) setErreur(e.message);
    } finally {
      if (ticket === generation.current) setBusy('');
    }
  };
  useEffect(() => {
    initialiser();
    return () => {
      generation.current++;
      requeteEnCours.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!edition || apercu) defiler();
  }, [messages, busy, apercu]);
  useEffect(() => {
    if (edition) editionRef.current?.focus({
      preventScroll: true
    });
  }, [edition?.id]);
  useEffect(() => {
    const cadre = cadreRef.current;
    if (!cadre) return;
    const mobile = window.matchMedia('(max-width:820px)');
    const viewport = window.visualViewport;
    let frame = 0;
    const mesurer = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (!mobile.matches) {
          cadre.style.removeProperty('--pilote-available');
          return;
        }
        const debut = cadre.getBoundingClientRect().top;
        const viewportBas = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
        const menu = cadre.closest('.pad-mobile')?.querySelector('.mobile-nav');
        const menuHaut = menu?.getBoundingClientRect().top;
        const bas = menuHaut > 0 ? Math.min(menuHaut, viewportBas) : viewportBas;
        const hauteur = Math.max(160, Math.floor(bas - Math.max(debut, 0) - 8));
        const valeur = hauteur + 'px';
        if (cadre.style.getPropertyValue('--pilote-available') !== valeur) cadre.style.setProperty('--pilote-available', valeur);
      });
    };
    mesurer();
    window.addEventListener('resize', mesurer, {
      passive: true
    });
    window.addEventListener('scroll', mesurer, {
      passive: true
    });
    viewport?.addEventListener('resize', mesurer, {
      passive: true
    });
    viewport?.addEventListener('scroll', mesurer, {
      passive: true
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', mesurer);
      window.removeEventListener('scroll', mesurer);
      viewport?.removeEventListener('resize', mesurer);
      viewport?.removeEventListener('scroll', mesurer);
    };
  }, []);
  const operation = async (nom, fn) => {
    if (verrou.current) return;
    verrou.current = true;
    generation.current++;
    setBusy(nom);
    setErreur('');
    try {
      await fn();
    } catch (e) {
      setErreur(e.message);
    } finally {
      verrou.current = false;
      setBusy('');
    }
  };
  const nouvelle = () => operation('création', async () => {
    const d = await requete(base, 'POST', {});
    const id = d.conversation?.id;
    if (!id) throw Error('Création non confirmée');
    const detail = await requete(url(id));
    appliquer(detail, id);
    setSaisie(drafts.current.get(id) || '');
    setEdition(null);
    setHistorique(false);
    await rafraichir();
    if (!window.matchMedia('(max-width:820px)').matches) champRef.current?.focus({
      preventScroll: true
    });
  });
  const effacer = conversation => {
    if (busy || !window.confirm('Supprimer uniquement « ' + (conversation.title || 'cette conversation') + ' » ? Cette action ne peut pas être annulée.')) return;
    operation('suppression', async () => {
      await requete(url(conversation.id), 'DELETE');
      const etaitActive = activeRef.current?.id === conversation.id;
      drafts.current.delete(conversation.id);
      if (etaitActive) {
        activeRef.current = null;
        setActive(null);
        setMessages([]);
        setSaisie('');
        setEdition(null);
        setConfirmationActive(false);
      }
      const liste = await rafraichir();
      if (etaitActive && liste[0]?.id) {
        const id = liste[0].id;
        appliquer(await requete(url(id)), id);
        setSaisie(drafts.current.get(id) || '');
      }
    });
  };
  const modifierSaisie = texte => {
    setSaisie(texte);
    if (activeRef.current?.id) drafts.current.set(activeRef.current.id, texte);
  };
  const envoyer = texte => {
    const message = String(texte || '').trim();
    if (!message || busy || edition) return;
    if (activeRef.current?.readOnly) return;
    operation('réponse', async () => {
      let conversation = activeRef.current;
      if (!conversation) {
        const created = await requete(base, 'POST', {});
        const newId = created.conversation?.id;
        if (!newId) throw Error('Création de conversation non confirmée');
        const detail = await requete(url(newId));
        appliquer(detail, newId);
        conversation = activeRef.current;
      }
      const pendingId = 'pending-' + Date.now();
      const precedents = messages;
      modifierSaisie('');
      setMessages(prev => [...prev, {
        id: pendingId,
        role: 'user',
        texte: message,
        creeAt: new Date().toISOString()
      }]);
      defiler();
      const data = {
        message
      };
      if (conversation.revision !== undefined) data.revision = conversation.revision;
      let answer;
      try {
        answer = await generer(url(conversation.id) + '/messages', 'POST', data);
      } catch (e) {
        try {
          const reloaded = await requete(url(conversation.id));
          appliquer(reloaded, conversation.id);
        } catch {
          setMessages(precedents);
          modifierSaisie(message);
        }
        throw e;
      }
      try {
        appliquer(await requete(url(conversation.id)), conversation.id);
      } catch (e) {
        setErreur('Message accepté, historique non rechargé. Ouvre de nouveau la conversation.');
        return;
      }
      if (answer.confirmation_requise === true) setConfirmationActive(true);
      if (answer.action && answer.resultat && !answer.resultat.erreur && !answer.confirmation_requise) window.dispatchEvent(new Event('5trade-refresh'));
      await rafraichir();
      if (!window.matchMedia('(max-width:820px)').matches) champRef.current?.focus({
        preventScroll: true
      });
    });
  };
  const renvoyer = () => {
    const conversation = activeRef.current,
      message = edition?.texte.trim();
    if (!conversation || conversation.readOnly || !edition || !message || busy) return;
    const index = messages.findIndex(m => m.id === edition.id);
    if (index < 0 || message === messages[index].texte) return;
    if (index < messages.length - 1 && !window.confirm('La suite de cette conversation sera remplacée par une nouvelle réponse. Les actions déjà effectuées ne seront ni rejouées ni annulées. Continuer ?')) return;
    operation('édition', async () => {
      const data = {
        message
      };
      if (conversation.revision !== undefined) data.revision = conversation.revision;
      await generer(url(conversation.id) + '/messages/' + encodeURIComponent(edition.id), 'PATCH', data);
      setEdition(null);
      try {
        appliquer(await requete(url(conversation.id)), conversation.id);
      } catch (e) {
        setErreur('Modification acceptée, historique non rechargé. Ouvre de nouveau la conversation.');
        return;
      }
      await rafraichir();
    });
  };
  const commandes = active?.commandes === true;
  const titre = active?.title || 'Pilote IA';
  const lectureSeule = active?.readOnly === true;
  return /*#__PURE__*/React.createElement("div", {
    className: "panel pilote-workspace pilote-modern",
    ref: cadreRef
  }, /*#__PURE__*/React.createElement("div", {
    className: "pilote-toolbar"
  }, /*#__PURE__*/React.createElement("button", {
    ref: historiqueRef,
    className: "btn ghost pilote-history-toggle",
    "aria-controls": "pilote-conversations",
    "aria-expanded": historique,
    onClick: () => setHistorique(v => !v)
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-clock-rotate-left",
    "aria-hidden": "true"
  }), "Historique"), /*#__PURE__*/React.createElement("div", {
    className: "pilote-toolbar-icon"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-wand-magic-sparkles",
    "aria-hidden": "true"
  })), /*#__PURE__*/React.createElement("div", {
    className: "pilote-toolbar-copy"
  }, /*#__PURE__*/React.createElement("strong", null, titre), /*#__PURE__*/React.createElement("small", null, commandes ? 'Conversation et commandes' : 'Espace de discussion · aucun ordre')), /*#__PURE__*/React.createElement("a", {
    className: "btn ghost pilote-command-link",
    href: "/pilote",
    title: "Ouvrir le Pilote de supervision et ses commandes"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-terminal",
    "aria-hidden": "true"
  }), "Mode commandes"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost",
    disabled: !!busy,
    onClick: nouvelle
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plus",
    "aria-hidden": "true"
  }), "Nouvelle conversation")), /*#__PURE__*/React.createElement("div", {
    className: "pilote-columns"
  }, /*#__PURE__*/React.createElement("aside", {
    className: 'pilote-history' + (historique ? ' is-open' : ''),
    id: "pilote-conversations",
    "aria-label": "Historique des conversations"
  }, /*#__PURE__*/React.createElement("div", {
    className: "pilote-sidebar-head"
  }, /*#__PURE__*/React.createElement("strong", null, "Conversations"), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost pilote-history-toggle",
    onClick: () => {
      setHistorique(false);
      historiqueRef.current?.focus();
    },
    "aria-label": "Fermer l\u2019historique"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-xmark",
    "aria-hidden": "true"
  }))), /*#__PURE__*/React.createElement("input", {
    className: "fld pilote-history-search",
    type: "search",
    value: recherche,
    onChange: e => setRecherche(e.target.value),
    placeholder: "Rechercher une conversation",
    "aria-label": "Rechercher une conversation"
  }), busy === 'historique' && /*#__PURE__*/React.createElement("p", {
    role: "status"
  }, "Chargement de l\u2019historique\u2026"), !conversations.length && !busy && /*#__PURE__*/React.createElement("p", null, "Aucune conversation enregistr\xE9e."), conversations.length > 0 && !busy && rechercheMinuscule && !conversationsVisibles.length && /*#__PURE__*/React.createElement("p", null, "Aucune conversation ne correspond \xE0 \xAB ", recherche.trim(), " \xBB."), conversationsVisibles.map(c => /*#__PURE__*/React.createElement("div", {
    className: 'pilote-history-row' + (active?.id === c.id ? ' is-selected' : ''),
    key: c.id
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "pilote-history-open",
    "aria-current": active?.id === c.id ? 'true' : undefined,
    disabled: !!busy,
    onClick: () => selectionner(c.id),
    title: c.title || 'Conversation sans titre'
  }, c.title || 'Conversation sans titre'), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost pilote-history-delete",
    disabled: !!busy,
    onClick: () => effacer(c),
    "aria-label": 'Supprimer ' + (c.title || 'la conversation')
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-trash",
    "aria-hidden": "true"
  }))))), /*#__PURE__*/React.createElement("div", {
    className: "pilote-main"
  }, /*#__PURE__*/React.createElement("div", {
    className: "pilote-thread",
    ref: filRef,
    role: "log",
    "aria-live": "polite",
    "aria-busy": busy === 'lecture'
  }, !messages.length && !busy && /*#__PURE__*/React.createElement("div", {
    className: "pro-chat-empty"
  }, /*#__PURE__*/React.createElement("span", null, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-comments",
    "aria-hidden": "true"
  })), /*#__PURE__*/React.createElement("h2", null, active ? 'Comment puis-je vous aider ?' : 'Une conversation à la fois'), /*#__PURE__*/React.createElement("p", null, active ? 'Écrivez votre premier message.' : 'Créez une conversation ou reprenez un échange enregistré.')), messages.map((m, i) => {
    const moi = m.role === 'user';
    const confirmation = !moi && commandes && confirmationActive && i === messages.length - 1 && !!m.action;
    return /*#__PURE__*/React.createElement("div", {
      key: m.id || i,
      style: {
        display: 'flex',
        gap: 10,
        marginBottom: 14,
        flexDirection: moi ? 'row-reverse' : 'row',
        alignItems: 'flex-start'
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        width: 28,
        height: 28,
        borderRadius: 8,
        flex: '0 0 auto',
        display: 'grid',
        placeItems: 'center',
        fontSize: 12,
        fontWeight: 700,
        background: moi ? 'var(--accent)' : 'var(--panel2)',
        color: moi ? '#fff' : 'var(--muted)',
        border: moi ? '1px solid transparent' : '1px solid var(--border)'
      }
    }, moi ? 'M' : '5'), /*#__PURE__*/React.createElement("div", {
      style: {
        minWidth: 0,
        maxWidth: 'min(720px, 86%)',
        width: edition?.id === m.id ? '100%' : undefined
      }
    }, edition?.id === m.id ? /*#__PURE__*/React.createElement("form", {
      className: "pilote-edit",
      onSubmit: e => {
        e.preventDefault();
        renvoyer();
      }
    }, /*#__PURE__*/React.createElement("textarea", {
      ref: editionRef,
      className: "fld",
      "aria-label": "Modifier le message",
      rows: 3,
      maxLength: 8000,
      value: edition.texte,
      onChange: e => setEdition(v => ({
        ...v,
        texte: e.target.value
      })),
      disabled: !!busy,
      onKeyDown: e => {
        if (e.key === 'Escape' && !busy) {
          e.preventDefault();
          setEdition(null);
        }
      }
    }), /*#__PURE__*/React.createElement("div", {
      className: "pilote-edit-actions"
    }, /*#__PURE__*/React.createElement("button", {
      type: "button",
      className: "btn ghost sm",
      disabled: !!busy,
      onClick: () => setEdition(null)
    }, "Annuler"), /*#__PURE__*/React.createElement("button", {
      className: "btn sm",
      disabled: !!busy || !edition.texte.trim() || edition.texte.trim() === m.texte
    }, "Modifier et renvoyer"))) : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
      style: {
        padding: '11px 14px',
        borderRadius: 14,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        fontSize: 14,
        lineHeight: 1.5,
        background: moi ? '#39291e' : 'var(--panel2)',
        color: moi ? '#ffe1c9' : 'var(--txt)',
        border: moi ? '1px solid transparent' : '1px solid var(--border)',
        borderBottomRightRadius: moi ? 5 : 14,
        borderBottomLeftRadius: moi ? 14 : 5
      }
    }, m.verbe === 'ÉVÉNEMENT' && (() => {
      const g = m.action && m.action.gravite || 'info';
      const c = g === 'bad' ? 'var(--bad)' : g === 'ok' ? 'var(--ok)' : g === 'warn' ? 'var(--warn)' : 'var(--accent2)';
      return /*#__PURE__*/React.createElement("span", {
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          marginBottom: 6,
          fontSize: 10.5,
          fontWeight: 700,
          letterSpacing: '.06em',
          textTransform: 'uppercase',
          color: c
        }
      }, /*#__PURE__*/React.createElement("i", {
        className: "fas fa-bolt",
        style: {
          fontSize: 10
        }
      }), "\xE9v\xE9nement");
    })(), m.verbe === 'ÉVÉNEMENT' && /*#__PURE__*/React.createElement("br", null), !moi && !(m.verbe === 'ÉVÉNEMENT') && window.PiloteMessage ? /*#__PURE__*/React.createElement("div", {
      className: "pilote-message"
    }, window.PiloteMessage.render(m.texte, React.createElement)) : m.texte), /*#__PURE__*/React.createElement("div", {
      style: {
        fontSize: 11,
        color: 'var(--dim)',
        marginTop: 5,
        textAlign: moi ? 'right' : 'left'
      }
    }, m.creeAt ? piloteHeure(m.creeAt) : '', moi && m.id != null && !lectureSeule && m.editable !== false && /*#__PURE__*/React.createElement("button", {
      className: "btn ghost sm pilote-edit-trigger",
      disabled: !!busy,
      onClick: () => setEdition({
        id: m.id,
        texte: m.texte
      }),
      "aria-label": "Modifier ce message"
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-pencil",
      "aria-hidden": "true"
    }), "Modifier"), m.action && m.action.verbe && /*#__PURE__*/React.createElement("span", {
      style: {
        marginLeft: 8,
        opacity: .85
      }
    }, "\xB7 ", m.action.verbe, m.action.sujet ? ` ${m.action.sujet}` : ''))), confirmation && /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        gap: 8,
        marginTop: 8
      }
    }, /*#__PURE__*/React.createElement("button", {
      className: "btn sm",
      onClick: () => envoyer('oui'),
      disabled: busy
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-check"
    }), "Oui"), /*#__PURE__*/React.createElement("button", {
      className: "btn ghost sm",
      onClick: () => envoyer('non'),
      disabled: busy
    }, /*#__PURE__*/React.createElement("i", {
      className: "fas fa-xmark"
    }), "Non"))));
  }), busy && /*#__PURE__*/React.createElement("div", {
    "aria-live": apercu ? 'off' : undefined,
    style: {
      display: 'flex',
      gap: 10,
      marginBottom: 14,
      alignItems: 'flex-start'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      width: 28,
      height: 28,
      borderRadius: 8,
      flex: '0 0 auto',
      display: 'grid',
      placeItems: 'center',
      fontSize: 12,
      fontWeight: 700,
      background: 'var(--panel2)',
      color: 'var(--muted)',
      border: '1px solid var(--border)'
    }
  }, "5"), /*#__PURE__*/React.createElement("div", {
    style: {
      padding: '14px 16px',
      borderRadius: 14,
      background: 'var(--panel2)',
      minWidth: 0,
      maxWidth: 'min(720px, 86%)',
      border: '1px solid var(--border)',
      color: 'var(--muted)',
      fontSize: 13
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-circle-notch fa-spin",
    "aria-hidden": "true"
  }), " ", busy === 'édition' ? 'Préparation de la nouvelle réponse…' : busy === 'réponse' ? 'En attente de la réponse…' : busy === 'suppression' ? 'Suppression de la conversation…' : 'Chargement…', apercu && /*#__PURE__*/React.createElement("div", {
    className: "pilote-message",
    style: {
      marginTop: 8,
      overflowWrap: 'anywhere'
    }
  }, window.PiloteMessage ? window.PiloteMessage.render(apercu, React.createElement) : apercu)))), /*#__PURE__*/React.createElement("div", {
    className: "pilote-composer"
  }, commandes && /*#__PURE__*/React.createElement("details", {
    className: "workspace-help",
    open: !messages.length || undefined
  }, /*#__PURE__*/React.createElement("summary", null, "Commandes rapides"), /*#__PURE__*/React.createElement("div", {
    className: "workspace-command-list"
  }, PILOTE_RACCOURCIS.map((r, i) => /*#__PURE__*/React.createElement("button", {
    key: i,
    className: "btn ghost sm",
    style: {
      padding: '5px 11px',
      fontSize: 12
    },
    onClick: () => envoyer(r.t),
    disabled: busy
  }, r.l)))), erreur && /*#__PURE__*/React.createElement("div", {
    role: "alert",
    className: "pilote-error"
  }, erreur, !active && /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    disabled: !!busy,
    onClick: initialiser
  }, "R\xE9essayer")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 10,
      alignItems: 'flex-end'
    }
  }, lectureSeule ? /*#__PURE__*/React.createElement("p", {
    className: "pilote-readonly"
  }, "Historique des commandes en lecture seule. ", /*#__PURE__*/React.createElement("a", {
    href: "/pilote"
  }, "Ouvrir le mode commandes"), " pour poursuivre.") : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("textarea", {
    ref: champRef,
    className: "fld",
    rows: 1,
    "aria-label": "Message au pilote IA",
    value: saisie,
    placeholder: commandes ? 'Écris un message ou une commande…' : 'Écris ton message…',
    maxLength: 8000,
    disabled: !active || !!busy || !!edition,
    style: {
      flex: 1,
      minHeight: 46,
      maxHeight: 150,
      resize: 'none',
      margin: 0
    },
    onChange: e => modifierSaisie(e.target.value),
    onKeyDown: e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) {
        e.preventDefault();
        envoyer(saisie);
      }
    }
  }), /*#__PURE__*/React.createElement("button", {
    className: "btn",
    onClick: () => envoyer(saisie),
    disabled: !active || !!busy || !!edition || !saisie.trim(),
    style: {
      minHeight: 46
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${busy ? 'fa-circle-notch fa-spin' : 'fa-paper-plane'}`,
    "aria-hidden": "true"
  }), "Envoyer"))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      justifyContent: 'space-between',
      gap: 10,
      marginTop: 8,
      fontSize: 11.5,
      color: 'var(--dim)'
    }
  }, /*#__PURE__*/React.createElement("span", null, lectureSeule ? 'Historique de supervision' : 'Entrée pour envoyer · Maj+Entrée pour un retour à la ligne'), /*#__PURE__*/React.createElement("span", null, messages.length, " message", messages.length > 1 ? 's' : ''))))));
}

// Shared workstation chrome: only real routes and measured terminal state.
function WorkstationNav({
  items,
  current,
  onNavigate,
  compact,
  onToggle
}) {
  const [query, setQuery] = useState('');
  const h = React.createElement;
  const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const groups = [['MARCHÉS', ['live', 'radar', 'signals', 'macro', 'analyze', 'news']], ['RECHERCHE', ['strategies', 'patterns', 'quant', 'add', 'history', 'termes']], ['PILOTAGE', ['pilote', 'risk', 'journal', 'alerts', 'outils', 'systeme', 'billing']]];
  const filtered = items.filter(n => (!n.hidden || query.trim()) && (!query.trim() || norm(n.label).includes(norm(query.trim()))));
  const navButton = n => h('button', {
    key: n.id,
    type: 'button',
    title: n.label,
    'aria-label': n.label,
    className: 'workspace-nav-link' + (current === n.id ? ' is-active' : ''),
    'aria-current': current === n.id ? 'page' : undefined,
    onClick: () => {
      onNavigate(n.id);
      setQuery('');
    }
  }, h('i', {
    className: 'fas ' + n.icon,
    'aria-hidden': true
  }), h('span', null, n.label));
  return h('aside', {
    className: 'workspace-sidebar',
    'aria-label': 'Navigation du terminal'
  }, h('div', {
    className: 'workspace-brand-row'
  }, h('button', {
    className: 'workspace-brand',
    type: 'button',
    'aria-label': '5TRADE — Terminal',
    onClick: () => onNavigate('live')
  }, h('span', null, '5'), h('span', {
    className: 'workspace-brand-word'
  }, 'TRADE')), h('button', {
    className: 'workspace-collapse',
    type: 'button',
    'aria-label': compact ? 'Déployer la navigation' : 'Réduire la navigation',
    'aria-expanded': !compact,
    onClick: () => {
      setQuery('');
      onToggle();
    }
  }, h('i', {
    className: 'fas ' + (compact ? 'fa-chevron-right' : 'fa-chevron-left'),
    'aria-hidden': true
  }))), h('label', {
    className: 'workspace-search'
  }, h('i', {
    className: 'fas fa-search',
    'aria-hidden': true
  }), h('input', {
    type: 'search',
    value: query,
    onChange: e => setQuery(e.target.value),
    placeholder: 'Rechercher une page',
    'aria-label': 'Rechercher une page'
  })), h('nav', {
    className: 'workspace-nav-list'
  }, groups.map(([label, ids]) => {
    const members = ids.map(id => filtered.find(n => n.id === id)).filter(Boolean);
    return members.length ? h('div', {
      key: label,
      className: 'workspace-nav-group'
    }, h('div', {
      className: 'workspace-nav-heading'
    }, label), members.map(navButton)) : null;
  }), !filtered.length && h('p', {
    className: 'workspace-nav-empty'
  }, 'Aucune page trouvée')), h('div', {
    className: 'workspace-sidebar-footer'
  }, h('span', {
    className: 'workspace-lock'
  }, h('i', {
    className: 'fas fa-shield-halved',
    'aria-hidden': true
  }), h('span', null, 'Observation & recherche')), h('small', null, 'Ordres réels non transmis · Démo manuelle dans Risk Center')));
}
function WorkstationMetrics({
  activeCount,
  price,
  live,
  offline,
  tickRate,
  decision,
  symbol
}) {
  const h = React.createElement;
  const entries = [['fa-layer-group', 'Marchés actifs', String(activeCount), 'Sélection du terminal'], ['fa-chart-line', 'Instrument', symbol === 'frxXAUUSD' ? 'XAUUSD' : symbol, 'Marché sélectionné'], ['fa-coins', 'Dernier prix', Number.isFinite(price) ? ttFmt(price) : '—', 'Dernière cotation reçue'], ['fa-satellite-dish', 'Flux', offline ? 'Cache' : live ? 'Connecté' : 'En attente', offline ? 'Données hors ligne' : 'Connexion du flux'], ['fa-wave-square', 'Ticks / seconde', live && !offline && Number.isFinite(tickRate) ? String(tickRate) : '—', 'Mesure locale du flux'], ['fa-shield-halved', 'Décision', decision?.decision || '—', 'Analyse, pas un ordre']];
  return h('section', {
    className: 'workspace-metrics',
    'aria-label': 'Indicateurs du terminal'
  }, entries.map(([icon, label, value, description]) => h('div', {
    className: 'workspace-metric',
    key: label
  }, h('div', {
    className: 'workspace-metric-label'
  }, h('i', {
    className: 'fas ' + icon,
    'aria-hidden': true
  }), label), h('strong', null, value), h('small', null, description))));
}
const ROUTE_TO_TAB = {
  '/dashboard': 'live',
  '/terminal': 'live',
  '/radar': 'radar',
  '/signals': 'signals',
  '/strategies': 'strategies',
  '/quant': 'quant',
  '/journal': 'journal',
  '/risk': 'risk',
  '/macro': 'macro',
  '/ai': 'pilote',
  '/news': 'news',
  '/history': 'history',
  '/terms': 'termes',
  '/glossary': 'termes',
  '/alerts': 'alerts',
  '/tools': 'outils',
  '/system': 'systeme',
  '/billing': 'billing',
  '/patterns': 'patterns'
};
const TAB_TO_ROUTE = {
  analyze: '/terminal#analyse',
  history: '/terminal#historique',
  add: '/strategies#ajouter',
  termes: '/patterns#glossaire',
  live: '/terminal',
  radar: '/radar',
  signals: '/signals',
  strategies: '/strategies',
  patterns: '/patterns',
  quant: '/quant',
  journal: '/journal',
  risk: '/risk',
  macro: '/macro',
  cot: '/macro#cot',
  pilote: '/ai',
  news: '/news',
  alerts: '/alerts',
  outils: '/tools',
  systeme: '/system',
  billing: '/billing'
};
function Dashboard({
  user,
  onLogout,
  pendingCommand,
  onCommandConsumed,
  themeMode,
  onToggleTheme,
  quickActions
}) {
  const [terminalTarget, setTerminalTarget] = useState(null);
  const [tab, setTab] = useState(() => {
    if (typeof window === 'undefined') return 'live';
    const root = ROUTE_TO_TAB[window.location.pathname] || 'live';
    const local = {
      'live#analyse': 'analyze',
      'live#historique': 'history',
      'strategies#ajouter': 'add',
      'patterns#glossaire': 'termes',
      'macro#cot': 'cot'
    };
    return local[root + window.location.hash] || root;
  });
  const [plusOuvert, setPlusOuvert] = useState(false);
  const [workspaceCompact, setWorkspaceCompact] = useState(() => {
    try {
      return localStorage.getItem('5trade_sidebar_compact') === '1';
    } catch {
      return false;
    }
  });
  const toggleWorkspace = () => setWorkspaceCompact(v => {
    try {
      localStorage.setItem('5trade_sidebar_compact', v ? '0' : '1');
    } catch {}
    return !v;
  });
  const navigateTab = useCallback(nextTab => {
    setTab(nextTab);
    setPlusOuvert(false);
    try {
      const targetPath = TAB_TO_ROUTE[nextTab];
      if (targetPath && window.location.pathname + window.location.hash !== targetPath) {
        window.history.replaceState(null, '', targetPath);
      }
    } catch {}
  }, []);
  const applyCommand = useCallback(cmd => {
    if (!cmd) return;
    if (cmd.route && ROUTE_TO_TAB[cmd.route]) {
      navigateTab(ROUTE_TO_TAB[cmd.route]);
    } else if (cmd.symbol) {
      navigateTab('live');
    }
  }, [navigateTab]);
  useEffect(() => {
    const onCommand = e => applyCommand(e?.detail);
    window.addEventListener('5trade:command', onCommand);
    return () => window.removeEventListener('5trade:command', onCommand);
  }, [applyCommand]);
  useEffect(() => {
    if (!pendingCommand) return;
    applyCommand(pendingCommand);
    if (typeof onCommandConsumed === 'function') onCommandConsumed();
  }, [pendingCommand, applyCommand, onCommandConsumed]);
  // Sur mobile, la barre du bas ne garde que l'essentiel ; le reste s'ouvre ici.
  const [result, setResult] = useState(null);
  const [strategies, setStrategies] = useState([]);
  const [history, setHistory] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadErrors, setLoadErrors] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [derivModalGlobal, setDerivModalGlobal] = useState(false);
  const [derivStatutGlobal, setDerivStatutGlobal] = useState(null);
  const [sonMuet, setSonMuet] = useState(() => SoundEngine.isMuted());
  const [raccourcisModal, setRaccourcisModal] = useState(false);
  useEffect(() => {
    api('/deriv/status').then(r => r.json()).then(d => {
      if (d.success) setDerivStatutGlobal(d);
    }).catch(() => {});
  }, []);
  const gChordRef = useRef(0);
  useEffect(() => {
    const CHORD_TO_TAB = {
      d: 'live',
      t: 'live',
      r: 'radar',
      s: 'signals',
      k: 'strategies',
      q: 'quant',
      j: 'journal',
      x: 'risk',
      m: 'macro',
      a: 'pilote',
      n: 'news',
      l: 'alerts',
      o: 'outils',
      y: 'systeme',
      p: 'patterns'
    };
    const onKeyDown = e => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const now = Date.now();
      if (now - gChordRef.current < 1000 && CHORD_TO_TAB[k]) {
        gChordRef.current = 0;
        e.preventDefault();
        navigateTab(CHORD_TO_TAB[k]);
        return;
      }
      if (k === 'g') {
        gChordRef.current = now;
        return;
      }
      if (k === 'm') {
        const m = SoundEngine.toggleMute();
        setSonMuet(m);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigateTab]);
  const load = useCallback(async () => {
    setRefreshing(true);
    const sources = [{
      path: '/knowledge',
      label: 'Stratégies',
      key: 'strategies',
      setter: setStrategies,
      array: true
    }, {
      path: '/history',
      label: 'Historique',
      key: 'history',
      setter: setHistory,
      array: true
    }, {
      path: '/stats',
      label: 'Statistiques',
      setter: setStats
    }];
    const results = await Promise.allSettled(sources.map(async source => {
      const data = await lireJsonApi(await api(source.path, {
        signal: AbortSignal.timeout(20000)
      }), source.label);
      const value = source.key ? data[source.key] : data;
      if (source.array && !Array.isArray(value)) throw Error('Format invalide');
      source.setter(value);
    }));
    setLoadErrors(sources.filter((_, i) => results[i].status === 'rejected').map(source => source.label));
    setLoading(false);
    setRefreshing(false);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  // Raccourcis clavier (theme.js) : nav (1-5), rafraîchir (R), fermer (Échap).
  // Seuls les onglets existants sont acceptés.
  useEffect(() => {
    const onNav = e => {
      if (NAV.some(n => n.id === e.detail)) {
        navigateTab(e.detail);
      }
    };
    const onRefresh = () => load();
    const onEscape = () => setPlusOuvert(false);
    window.addEventListener('5trade-nav', onNav);
    window.addEventListener('5trade-refresh', onRefresh);
    window.addEventListener('5trade-escape', onEscape);
    return () => {
      window.removeEventListener('5trade-nav', onNav);
      window.removeEventListener('5trade-refresh', onRefresh);
      window.removeEventListener('5trade-escape', onEscape);
    };
  }, [load, navigateTab]);
  const del = async id => {
    try {
      await lireJsonApi(await api(`/knowledge/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      }), 'Suppression');
      await load();
    } catch {
      setLoadErrors(previous => [...new Set([...previous, 'Suppression de stratégie'])]);
    }
  };

  // Report d'un plan d'analyse vers le journal : on bascule d'onglet et on
  // transmet le contexte. `_t` force un nouvel objet pour que l'effet du
  // Journal se redéclenche même si on clique deux fois sur le même plan.
  const [prefill, setPrefill] = useState(null);
  const sendToJournal = data => {
    setPrefill({
      ...data,
      _t: Date.now()
    });
    navigateTab('journal');
  };

  // Onglets toujours visibles sur mobile, et ceux ranges dans « Plus ».
  const NAV_PRINCIPAL = ['live', 'analyze', 'strategies', 'journal'];
  const NAV_SECONDAIRE = ['radar', 'signals', 'macro', 'patterns', 'quant', 'risk', 'pilote', 'alerts', 'systeme'];
  const NAV = [{
    id: 'live',
    label: 'Terminal',
    icon: 'fa-satellite-dish'
  }, {
    id: 'radar',
    label: 'Market Radar',
    icon: 'fa-compass'
  }, {
    id: 'signals',
    label: 'Signaux',
    icon: 'fa-bolt'
  }, {
    id: 'macro',
    label: 'Macro',
    icon: 'fa-earth-africa'
  }, {
    id: 'analyze',
    label: 'Analyse',
    icon: 'fa-crosshairs'
  },
  // Le pilote conversationnel est une entrée de premier niveau : c'est le seul
  // endroit où l'on pilote réellement le système (CRUD complet) sans chercher
  // un bouton dans six onglets.
  {
    id: 'pilote',
    label: 'Pilote IA',
    icon: 'fa-comments'
  }, {
    id: 'add',
    label: 'Ajouter',
    icon: 'fa-circle-plus',
    hidden: true
  }, {
    id: 'strategies',
    label: 'Stratégies',
    icon: 'fa-book'
  }, {
    id: 'patterns',
    label: 'Motifs',
    icon: 'fa-shapes'
  }, {
    id: 'quant',
    label: 'Quant Lab',
    icon: 'fa-flask'
  }, {
    id: 'risk',
    label: 'Risk Center',
    icon: 'fa-scale-balanced'
  }, {
    id: 'journal',
    label: 'Journal',
    icon: 'fa-receipt'
  },
  // Les news sont une entrée de premier niveau : un système de trading qui
  // ignore le calendrier économique trade dans le vide.
  {
    id: 'news',
    label: 'News',
    icon: 'fa-newspaper',
    hidden: true
  }, {
    id: 'cot',
    label: 'Positionnement COT',
    icon: 'fa-chart-column',
    hidden: true
  }, {
    id: 'history',
    label: 'Historique',
    icon: 'fa-clock-rotate-left',
    hidden: true
  }, {
    id: 'termes',
    label: 'Termes',
    icon: 'fa-graduation-cap',
    hidden: true
  }, {
    id: 'alerts',
    label: 'Alertes',
    icon: 'fa-bell'
  }, {
    id: 'outils',
    label: 'Outils',
    icon: 'fa-toolbox',
    hidden: true
  },
  // Le modèle et le risque sont deux entrées de premier niveau du produit :
  // ce sont les seules qui disent si un signal vaut quelque chose et de quelle
  // taille le prendre.
  {
    id: 'systeme',
    label: 'Système',
    icon: 'fa-shield-halved'
  }, {
    id: 'billing',
    label: 'Abonnement',
    icon: 'fa-credit-card'
  }];
  const [headerOpen, setHeaderOpen] = useState(false);
  const rootTab = workspaceRoot(tab);
  return /*#__PURE__*/React.createElement("div", {
    style: {
      minHeight: '100vh'
    },
    className: `pad-mobile${workspaceCompact ? " workspace-compact" : ""}`
  }, /*#__PURE__*/React.createElement("a", {
    className: "workspace-skip",
    href: "#workspace-content"
  }, "Aller au contenu principal"), /*#__PURE__*/React.createElement("header", {
    style: {
      position: 'sticky',
      top: 0,
      zIndex: 40,
      borderBottom: '1px solid var(--border)',
      background: 'rgba(9,13,20,.82)',
      backdropFilter: 'blur(16px)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "hdr",
    style: {
      maxWidth: 1240,
      margin: '0 auto',
      padding: '12px 20px',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 14,
      flexWrap: 'wrap'
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "workspace-header-title",
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "workspace-page-title"
  }, /*#__PURE__*/React.createElement("span", {
    className: "workspace-mobile-brand"
  }, "5TRADE"), /*#__PURE__*/React.createElement("h1", null, tab === 'live' ? 'Centre de trading' : NAV.find(n => n.id === tab)?.label)), /*#__PURE__*/React.createElement("span", {
    className: "badge workspace-header-meta",
    style: {
      background: 'rgba(16,185,129,.12)',
      color: '#34d399'
    }
  }, "Espace de travail"), /*#__PURE__*/React.createElement("span", {
    className: "badge workspace-header-meta",
    style: {
      background: 'rgba(148,163,184,.1)',
      color: 'var(--dim)'
    },
    title: "Version de l'interface. Si elle ne correspond pas \xE0 la derni\xE8re livr\xE9e, rechargez avec Ctrl+Maj+R."
  }, UI_VERSION), stats && /*#__PURE__*/React.createElement("span", {
    className: "badge workspace-header-meta",
    style: {
      background: 'rgba(148,163,184,.1)',
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-database"
  }), stats.total, " strat\xE9gies")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm workspace-header-toggle",
    "aria-expanded": headerOpen,
    "aria-controls": "workspace-header-controls",
    onClick: () => setHeaderOpen(v => !v)
  }, "Options"), /*#__PURE__*/React.createElement("div", {
    id: "workspace-header-controls",
    className: 'workspace-header-controls' + (headerOpen ? ' is-open' : ''),
    style: {
      display: 'flex',
      alignItems: 'center',
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    className: "btn sm",
    style: {
      padding: '4px 10px',
      fontSize: 11,
      background: derivStatutGlobal && derivStatutGlobal.connecte ? 'rgba(34,211,138,0.18)' : 'rgba(239,68,68,0.15)',
      color: derivStatutGlobal && derivStatutGlobal.connecte ? 'var(--ok)' : 'var(--bad)',
      border: `1px solid ${derivStatutGlobal && derivStatutGlobal.connecte ? 'rgba(34,211,138,0.4)' : 'rgba(239,68,68,0.4)'}`
    },
    onClick: () => setDerivModalGlobal(true),
    title: "Broker Deriv : Token & App ID"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-plug",
    style: {
      marginRight: 5
    }
  }), derivStatutGlobal && derivStatutGlobal.connecte ? `Deriv : ${derivStatutGlobal.account ? derivStatutGlobal.account.loginid : 'Connecté'} ($${Number(derivStatutGlobal.account ? derivStatutGlobal.account.balance : 0).toFixed(0)})` : 'Broker Deriv'), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    style: {
      padding: '4px 8px',
      fontSize: 11
    },
    onClick: () => {
      const m = SoundEngine.toggleMute();
      setSonMuet(m);
    },
    title: sonMuet ? 'Activer le son des alertes et ordres (Touche M)' : 'Couper le son (Touche M)'
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${sonMuet ? 'fa-volume-xmark' : 'fa-volume-high'}`,
    style: {
      color: sonMuet ? '#f87171' : '#38bdf8'
    }
  })), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    style: {
      padding: '4px 8px',
      fontSize: 11
    },
    onClick: () => setRaccourcisModal(true),
    title: "Raccourcis clavier pro"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-keyboard",
    style: {
      marginRight: 4
    }
  }), "Touches"), typeof onToggleTheme === 'function' && !quickActions && /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    style: {
      padding: '4px 8px',
      fontSize: 11
    },
    onClick: onToggleTheme,
    title: themeMode === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair'
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${themeMode === 'light' ? 'fa-moon' : 'fa-sun'}`,
    style: {
      marginRight: 4,
      color: 'var(--accent)'
    }
  }), themeMode === 'light' ? 'Sombre' : 'Clair'), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12.5,
      color: 'var(--muted)'
    }
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-user-astronaut",
    style: {
      marginRight: 6
    }
  }), user.username, user.handle && /*#__PURE__*/React.createElement("span", {
    style: {
      color: 'var(--dim)'
    }
  }, " \xB7 ", user.handle)), /*#__PURE__*/React.createElement("button", {
    className: "btn ghost sm",
    "aria-label": "D\xE9connexion",
    onClick: onLogout
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-right-from-bracket"
  }), "D\xE9connexion"), /*#__PURE__*/React.createElement("small", {
    className: "workspace-mobile-version"
  }, UI_VERSION)), quickActions)), /*#__PURE__*/React.createElement("main", {
    className: "wrap",
    id: "workspace-content",
    tabIndex: -1
  }, /*#__PURE__*/React.createElement(WorkstationNav, {
    items: NAV,
    current: rootTab,
    onNavigate: navigateTab,
    compact: workspaceCompact,
    onToggle: toggleWorkspace
  }), workspaceGroups[rootTab] && /*#__PURE__*/React.createElement(WorkspaceTabs, {
    label: "Sections de la page",
    items: workspaceGroups[rootTab],
    value: tab,
    onChange: navigateTab
  }), loadErrors.length > 0 && /*#__PURE__*/React.createElement("div", {
    className: "workspace-notice",
    role: "status"
  }, /*#__PURE__*/React.createElement("i", {
    className: "fas fa-triangle-exclamation",
    "aria-hidden": "true"
  }), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("strong", null, "Chargement partiel"), /*#__PURE__*/React.createElement("small", null, loadErrors.join(' · '), " : donn\xE9es non actualis\xE9es.")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    className: "btn ghost sm",
    disabled: refreshing,
    onClick: load
  }, refreshing ? 'Actualisation…' : 'Réessayer')), loading ? /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'grid',
      gap: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    className: "stat-grid"
  }, [0, 1, 2].map(i => /*#__PURE__*/React.createElement("div", {
    key: i,
    className: "panel",
    style: {
      padding: 18
    }
  }, /*#__PURE__*/React.createElement(Skeleton, {
    h: 11,
    w: "52%"
  }), /*#__PURE__*/React.createElement(Skeleton, {
    h: 28,
    w: "40%",
    style: {
      marginTop: 10
    }
  })))), /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 22
    }
  }, /*#__PURE__*/React.createElement(Skeleton, {
    h: 16,
    w: "34%"
  }), /*#__PURE__*/React.createElement(Skeleton, {
    h: 44,
    style: {
      marginTop: 16
    }
  }), /*#__PURE__*/React.createElement(Skeleton, {
    h: 120,
    style: {
      marginTop: 12
    }
  }))) : /*#__PURE__*/React.createElement(React.Fragment, null, tab === 'analyze' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    className: "stat-grid",
    style: {
      marginBottom: 18
    }
  }, /*#__PURE__*/React.createElement(StatTile, {
    icon: "fa-database",
    label: "Strat\xE9gies",
    value: stats?.total || 0,
    color: "#60a5fa",
    delay: 0
  }), /*#__PURE__*/React.createElement(StatTile, {
    icon: "fa-globe",
    label: "Scrap\xE9es du web",
    value: (stats?.bySource?.search || 0) + (stats?.bySource?.scrape || 0),
    color: "var(--accent2)",
    delay: 70
  }), /*#__PURE__*/React.createElement(StatTile, {
    icon: "fa-clock-rotate-left",
    label: "Analyses",
    value: history.length,
    color: "#34d399",
    delay: 140
  })), /*#__PURE__*/React.createElement(Analyzer, {
    onDone: setResult
  }), result && /*#__PURE__*/React.createElement(Result, {
    result: result,
    onToJournal: sendToJournal
  })), /*#__PURE__*/React.createElement(Garde, null, tab === 'live' && /*#__PURE__*/React.createElement(LiveMarket, {
    onToJournal: sendToJournal,
    target: terminalTarget,
    onTargetConsumed: () => setTerminalTarget(null)
  }), tab === 'radar' && (typeof MarketRadarPage === 'function' ? /*#__PURE__*/React.createElement(MarketRadarPage, {
    api: api,
    onOpenTerminal: t => {
      if (t?.symbol) setTerminalTarget(t);
      navigateTab('live');
    }
  }) : /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, "Module Market Radar non charg\xE9 \u2014 rechargez avec Ctrl+Maj+R.")), tab === 'signals' && (typeof SignalsCenterPage === 'function' ? /*#__PURE__*/React.createElement(SignalsCenterPage, {
    api: api,
    onToJournal: sendToJournal,
    onOpenTerminal: t => {
      if (t?.symbol) setTerminalTarget(t);
      navigateTab('live');
    }
  }) : /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, "Module Signaux non charg\xE9 \u2014 rechargez avec Ctrl+Maj+R.")), (tab === 'macro' || tab === 'cot') && (typeof MacroCenterPage === 'function' ? /*#__PURE__*/React.createElement(MacroCenterPage, {
    api: api,
    view: tab === 'cot' ? 'cot' : 'calendar',
    onOpenNews: () => navigateTab('news')
  }) : /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, "Module Macro non charg\xE9 \u2014 rechargez avec Ctrl+Maj+R.")), tab === 'quant' && (typeof QuantLabPage === 'function' ? /*#__PURE__*/React.createElement(QuantLabPage, {
    api: api
  }) : /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, "Module Quant Lab non charg\xE9 \u2014 rechargez avec Ctrl+Maj+R.")), tab === 'risk' && (typeof RiskCenterPage === 'function' ? /*#__PURE__*/React.createElement(RiskCenterPage, {
    api: api
  }) : /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, "Module Risk Center non charg\xE9 \u2014 rechargez avec Ctrl+Maj+R.")), tab === 'patterns' && (typeof PatternsPage === 'function' ? /*#__PURE__*/React.createElement(PatternsPage, {
    api: api
  }) : /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, "Module Motifs non charg\xE9 \u2014 rechargez avec Ctrl+Maj+R.")), tab === 'pilote' && /*#__PURE__*/React.createElement(Pilote, null), tab === 'add' && /*#__PURE__*/React.createElement(AddKnowledge, {
    refresh: load
  }), tab === 'strategies' && /*#__PURE__*/React.createElement(Strategies, {
    strategies: strategies,
    onDelete: del,
    onSaved: load,
    onAdd: () => navigateTab('add')
  }), tab === 'journal' && /*#__PURE__*/React.createElement(Journal, {
    prefill: prefill,
    onPrefillUsed: () => setPrefill(null),
    strategies: strategies
  }), tab === 'history' && /*#__PURE__*/React.createElement(History, {
    history: history
  }), tab === 'termes' && /*#__PURE__*/React.createElement(Termes, null), tab === 'news' && /*#__PURE__*/React.createElement(NewsPage, null), tab === 'alerts' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement(OperationsCenter, {
    notificationsOnly: true
  }), /*#__PURE__*/React.createElement(Alertes, null)), tab === 'outils' && /*#__PURE__*/React.createElement(Outils, null), tab === 'systeme' && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement(OperationsCenter, null), /*#__PURE__*/React.createElement(Systeme, null)), tab === 'billing' && (typeof BillingAccountPage === 'function' ? /*#__PURE__*/React.createElement(BillingAccountPage, {
    api: api
  }) : /*#__PURE__*/React.createElement("div", {
    className: "panel",
    style: {
      padding: 18
    }
  }, "Module Abonnement non charg\xE9 \u2014 rechargez avec Ctrl+Maj+R."))))), /*#__PURE__*/React.createElement("nav", {
    className: "mobile-nav",
    "aria-label": "Navigation mobile"
  }, NAV.filter(n => NAV_PRINCIPAL.includes(n.id)).map(n => /*#__PURE__*/React.createElement("button", {
    key: n.id,
    "aria-label": n.label,
    className: `mnav-btn ${rootTab === n.id ? 'on' : ''}`,
    "aria-current": rootTab === n.id ? 'page' : undefined,
    onClick: () => navigateTab(n.id)
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${n.icon}`,
    "aria-hidden": "true",
    style: {
      fontSize: 16
    }
  }), n.label)), /*#__PURE__*/React.createElement("button", {
    className: `mnav-btn ${plusOuvert || NAV_SECONDAIRE.includes(rootTab) ? 'on' : ''}`,
    "aria-label": plusOuvert ? 'Fermer' : 'Plus',
    "aria-expanded": plusOuvert,
    "aria-controls": "workspace-mobile-menu",
    onClick: () => setPlusOuvert(o => !o)
  }, /*#__PURE__*/React.createElement("i", {
    className: `fas ${plusOuvert ? 'fa-xmark' : 'fa-ellipsis'}`,
    "aria-hidden": "true",
    style: {
      fontSize: 16
    }
  }), plusOuvert ? 'Fermer' : 'Plus')), window.DesignBook?.MobileSheet ? React.createElement(window.DesignBook.MobileSheet, {
    open: plusOuvert,
    title: 'Modules & Navigation',
    id: 'workspace-mobile-menu',
    onClose: () => setPlusOuvert(false)
  }, NAV.filter(n => NAV_SECONDAIRE.includes(n.id)).map(n => /*#__PURE__*/React.createElement("button", {
    key: n.id,
    type: "button",
    "aria-label": n.label,
    "aria-current": rootTab === n.id ? 'page' : undefined,
    className: 'btn ghost ' + (rootTab === n.id ? 'on' : ''),
    onClick: () => navigateTab(n.id)
  }, /*#__PURE__*/React.createElement("i", {
    className: 'fas ' + n.icon,
    "aria-hidden": "true"
  }), n.label))) : plusOuvert && /*#__PURE__*/React.createElement("div", {
    className: "mobile-plus",
    id: "workspace-mobile-menu"
  }, NAV.filter(n => NAV_SECONDAIRE.includes(n.id)).map(n => /*#__PURE__*/React.createElement("button", {
    key: n.id,
    "aria-label": n.label,
    className: rootTab === n.id ? 'on' : '',
    onClick: () => navigateTab(n.id)
  }, /*#__PURE__*/React.createElement("i", {
    className: 'fas ' + n.icon,
    "aria-hidden": "true"
  }), n.label))), /*#__PURE__*/React.createElement(DerivModal, {
    ouvert: derivModalGlobal,
    onClose: () => setDerivModalGlobal(false),
    onRefresh: st => setDerivStatutGlobal(st)
  }), /*#__PURE__*/React.createElement(RaccourcisModal, {
    ouvert: raccourcisModal,
    onClose: () => setRaccourcisModal(false)
  }));
}

/* ══════════════ APP ══════════════ */

function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingCommand, setPendingCommand] = useState(null);
  const themeSeqRef = useRef(0);
  const [themeMode, setThemeMode] = useState(() => window.ThemeManager?.actuel?.() || (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'));
  const [lang, setLang] = useState(() => {
    try {
      const saved = localStorage.getItem('5trade_lang');
      return saved === 'en' ? 'en' : 'fr';
    } catch (_) {
      return 'fr';
    }
  });
  const toggleLang = () => {
    const next = lang === 'en' ? 'fr' : 'en';
    setLang(next);
    document.documentElement.lang = next;
    try {
      localStorage.setItem('5trade_lang', next);
    } catch (_) {}
    api('/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        locale: next
      })
    }).catch(() => {});
  };
  const toggleTheme = () => {
    const next = themeMode === 'light' ? 'dark' : 'light';
    themeSeqRef.current += 1;
    const effective = window.ThemeManager?.appliquer ? window.ThemeManager.appliquer(next) : next;
    if (!window.ThemeManager?.appliquer) {
      if (effective === 'light') document.documentElement.setAttribute('data-theme', 'light');else document.documentElement.removeAttribute('data-theme');
      try {
        localStorage.setItem('5trade-theme', next);
      } catch (_) {}
    }
    setThemeMode(effective);
    api('/preferences', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        theme: next
      })
    }).catch(() => {});
  };
  useEffect(() => {
    const onTheme = e => {
      const eff = e?.detail?.effective || (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
      setThemeMode(eff);
    };
    window.addEventListener('5trade-theme', onTheme);
    return () => window.removeEventListener('5trade-theme', onTheme);
  }, []);
  useEffect(() => {
    api('/me').then(r => r.ok ? r.json() : null).then(d => {
      if (d?.user) setUser(d.user);
    }).catch(() => {}).finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    if (!user) return;
    const seqAtStart = themeSeqRef.current;
    api('/preferences').then(r => r.ok ? r.json() : null).then(d => {
      if (d?.preferences) {
        window.__5tradePrefs = d.preferences;
        if (d.preferences.locale === 'fr' || d.preferences.locale === 'en') {
          setLang(d.preferences.locale);
          document.documentElement.lang = d.preferences.locale;
        }
        if (themeSeqRef.current !== seqAtStart) return;
        const prefTheme = d.preferences.theme;
        if (prefTheme === 'light' || prefTheme === 'dark' || prefTheme === 'system') {
          const effective = window.ThemeManager?.appliquer ? window.ThemeManager.appliquer(prefTheme) : prefTheme === 'light' ? 'light' : 'dark';
          if (!window.ThemeManager?.appliquer) {
            if (effective === 'light') document.documentElement.setAttribute('data-theme', 'light');else document.documentElement.removeAttribute('data-theme');
            try {
              localStorage.setItem('5trade-theme', prefTheme);
            } catch (_) {}
          }
          setThemeMode(effective);
        }
      }
    }).catch(() => {});
  }, [user]);
  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const logout = async () => {
    try {
      await api('/logout', {
        method: 'POST'
      });
    } catch {}
    setUser(null);
  };
  if (checking) {
    return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
      style: {
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 20
      }
    }, /*#__PURE__*/React.createElement(Loader3D, {
      size: 56
    }), /*#__PURE__*/React.createElement("span", {
      style: {
        color: 'var(--muted)',
        fontSize: 13
      }
    }, "Chargement de 5trade\u2026"))));
  }
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement(CommandPaletteOverlay, {
    open: paletteOpen && !!user,
    onClose: () => setPaletteOpen(false),
    onSelect: cmd => setPendingCommand({
      ...cmd,
      _ts: Date.now()
    })
  }), user ? /*#__PURE__*/React.createElement(Dashboard, {
    user: user,
    onLogout: logout,
    pendingCommand: pendingCommand,
    onCommandConsumed: () => setPendingCommand(null),
    themeMode: themeMode,
    onToggleTheme: toggleTheme,
    quickActions: typeof V2FloatingBar === 'function' ? /*#__PURE__*/React.createElement(V2FloatingBar, {
      onOpenPalette: () => setPaletteOpen(true),
      themeMode: themeMode,
      onToggleTheme: toggleTheme,
      lang: lang,
      onToggleLang: toggleLang
    }) : null
  }) : /*#__PURE__*/React.createElement(Auth, {
    onLogin: setUser
  }));
}
ReactDOM.createRoot(document.getElementById('root')).render(/*#__PURE__*/React.createElement(App, null));
