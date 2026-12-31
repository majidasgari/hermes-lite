(function () {
  'use strict';
  try {
    var loc = window.location;
    if (!loc || (loc.protocol !== 'http:' && loc.protocol !== 'https:')) return;

    var state = window.__hlIdentityState;
    if (!state) {
      state = { cfg: null, installed: false };
      try {
        Object.defineProperty(window, '__hlIdentityState', { value: state, configurable: true });
      } catch (e) {
        window.__hlIdentityState = state;
      }
    }
    state.cfg = window.__hlIdentityCfg || null;
    function broadcastCfg() {
      try {
        var frames = window.frames;
        if (!frames || !frames.length) return;
        for (var i = 0; i < frames.length; i++) {
          try {
            frames[i].postMessage({ __hlIdentityCfg: state.cfg }, '*');
          } catch (e) {}
        }
      } catch (e) {}
    }
    if (!state.msgBound) {
      state.msgBound = true;
      try {
        window.addEventListener('message', function (ev) {
          try {
            var d = ev && ev.data;
            if (!d || !d.__hlIdentityCfg || typeof d.__hlIdentityCfg !== 'object') return;
            state.cfg = d.__hlIdentityCfg;
            broadcastCfg();
          } catch (e) {}
        });
      } catch (e) {}
    }
    if (state.installed) {
      broadcastCfg();
      return;
    }
    state.installed = true;

    var NativeDTF = Intl.DateTimeFormat;
    var dateProto = Date.prototype;
    var nativeGetTimezoneOffset = dateProto.getTimezoneOffset;
    var nativeToString = dateProto.toString;
    var nativeToTimeString = dateProto.toTimeString;
    var nativeToLocaleString = dateProto.toLocaleString;
    var nativeToLocaleDateString = dateProto.toLocaleDateString;
    var nativeToLocaleTimeString = dateProto.toLocaleTimeString;

    var nav = window.navigator || null;
    var navNative = nav ? {
      userAgent: nav.userAgent,
      appVersion: nav.appVersion,
      platform: nav.platform,
      userAgentData: nav.userAgentData
    } : null;
    var geo = nav && nav.geolocation ? nav.geolocation : null;
    var geoNative = geo ? {
      get: geo.getCurrentPosition,
      watch: geo.watchPosition,
      clear: geo.clearWatch
    } : null;

    function def(obj, name, value) {
      try {
        Object.defineProperty(obj, name, { value: value, configurable: true, writable: true });
      } catch (e) {
        try { obj[name] = value; } catch (e2) {}
      }
    }

    function normHost(h) {
      var s = String(h == null ? '' : h).trim().toLowerCase();
      if (!s) return '';
      if (s.charAt(0) === '[') {
        var end = s.indexOf(']');
        if (end > 0) s = s.slice(1, end);
      } else {
        var first = s.indexOf(':');
        if (first >= 0 && first === s.lastIndexOf(':')) {
          var port = s.slice(first + 1);
          if (port && /^\d+$/.test(port)) s = s.slice(0, first);
        }
      }
      while (s.length > 1 && s.charAt(s.length - 1) === '.') s = s.slice(0, -1);
      return s;
    }

    function ipv4(s) {
      var p = String(s).split('.');
      if (p.length !== 4) return null;
      var out = [];
      for (var i = 0; i < 4; i++) {
        if (!/^\d{1,3}$/.test(p[i])) return null;
        var n = Number(p[i]);
        if (n > 255) return null;
        out.push(n);
      }
      return out;
    }

    function hostIsDirect(c, rawHost) {
      var host = normHost(rawHost);
      if (!host) return true;
      if (host === 'localhost' || host.slice(-10) === '.localhost') return true;
      if (host === '::1') return true;
      if (host.slice(-6) === '.local') return true;
      var v4 = ipv4(host);
      if (v4) {
        if (v4[0] === 127 || v4[0] === 10) return true;
        if (v4[0] === 172 && v4[1] >= 16 && v4[1] <= 31) return true;
        if (v4[0] === 192 && v4[1] === 168) return true;
      }
      var list = String(c.proxyDirect == null ? '' : c.proxyDirect).split(/\r?\n/);
      for (var i = 0; i < list.length; i++) {
        var t = String(list[i]).trim();
        if (!t || t.charAt(0) === '#' || t.slice(0, 2) === '//') continue;
        if (t.indexOf('regexp:') === 0 || t.indexOf('geosite:') === 0 || t.indexOf('geoip:') === 0) continue;
        if (t.indexOf('domain:') === 0) {
          var rd = t.slice(7).trim().toLowerCase();
          if (rd && (host === rd || host.slice(-(rd.length + 1)) === '.' + rd)) return true;
          continue;
        }
        if (t.indexOf('full:') === 0) {
          var rf = t.slice(5).trim().toLowerCase();
          if (rf && host === rf) return true;
          continue;
        }
        if (t.indexOf('keyword:') === 0) {
          var rk = t.slice(8).trim().toLowerCase();
          if (rk && host.indexOf(rk) >= 0) return true;
          continue;
        }
        if (t.indexOf('/') >= 0 || t.indexOf(':') >= 0) continue;
        var token = t.toLowerCase();
        if (/^[0-9.]+$/.test(token)) {
          if (ipv4(token) && host === token) return true;
        } else if (host === token || host.slice(-(token.length + 1)) === '.' + token) {
          return true;
        }
      }
      if (c.proxyIran !== false && (host === 'ir' || host.slice(-3) === '.ir')) return true;
      return false;
    }

    function active() {
      var c = state.cfg;
      if (!c || c.on !== true) return false;
      var p = window.location.protocol;
      if (p !== 'http:' && p !== 'https:') return false;
      if (c.scope === 'all') return true;
      if (!c.proxyActive) return false;
      var host = normHost(window.location.hostname);
      if (!host) return false;
      return !hostIsDirect(c, host);
    }

    // ---------- timezone ----------
    function tzActiveName() {
      var c = state.cfg;
      if (!active() || !c) return '';
      return typeof c.tz === 'string' ? c.tz : '';
    }

    function tzNumericParts(tz, ms) {
      var dtf = new NativeDTF('en-US', {
        timeZone: tz,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hourCycle: 'h23'
      });
      var parts = dtf.formatToParts(new Date(ms));
      var m = {};
      for (var i = 0; i < parts.length; i++) m[parts[i].type] = parts[i].value;
      if (m.hour === '24') m.hour = '00';
      return m;
    }

    function tzDisplayParts(tz, ms) {
      var dtf = new NativeDTF('en-US', {
        timeZone: tz,
        weekday: 'short', month: 'short', day: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hourCycle: 'h23'
      });
      var parts = dtf.formatToParts(new Date(ms));
      var m = {};
      for (var i = 0; i < parts.length; i++) m[parts[i].type] = parts[i].value;
      if (m.hour === '24') m.hour = '00';
      return m;
    }

    function tzOffsetMin(tz, ms) {
      try {
        var p = tzNumericParts(tz, ms);
        var y = Number(p.year), mo = Number(p.month), d = Number(p.day);
        var hh = Number(p.hour), mm = Number(p.minute), ss = Number(p.second);
        if (!isFinite(y) || !isFinite(mo) || !isFinite(d)) return NaN;
        var asUTC = Date.UTC(y, mo - 1, d, hh, mm, ss);
        return Math.round((ms - asUTC) / 60000);
      } catch (e) {
        return NaN;
      }
    }

    function offsetLabel(min) {
      var sign = min > 0 ? '-' : '+';
      var a = Math.abs(min);
      var hh = Math.floor(a / 60);
      var mm = a % 60;
      function two(n) { return (n < 10 ? '0' : '') + n; }
      return 'GMT' + sign + two(hh) + two(mm);
    }

    function fakeDateString(tz, ms, timeOnly) {
      try {
        var p = tzDisplayParts(tz, ms);
        var off = tzOffsetMin(tz, ms);
        if (!isFinite(off)) return null;
        var clock = p.hour + ':' + p.minute + ':' + p.second + ' ' + offsetLabel(off) + ' (' + tz + ')';
        if (timeOnly) return clock;
        return p.weekday + ' ' + p.month + ' ' + p.day + ' ' + p.year + ' ' + clock;
      } catch (e) {
        return null;
      }
    }

    function withTzOptions(opts, tz) {
      if (opts == null) return { timeZone: tz };
      if (typeof opts === 'object' && opts.timeZone === undefined) {
        var copy = {};
        for (var k in opts) {
          if (Object.prototype.hasOwnProperty.call(opts, k)) copy[k] = opts[k];
        }
        copy.timeZone = tz;
        return copy;
      }
      return opts;
    }

    def(dateProto, 'getTimezoneOffset', function () {
      var tz = tzActiveName();
      if (!tz) return nativeGetTimezoneOffset.call(this);
      var ms = this.getTime();
      if (!isFinite(ms)) return NaN;
      var off = tzOffsetMin(tz, ms);
      return isFinite(off) ? off : nativeGetTimezoneOffset.call(this);
    });

    function wrapDateLocale(name, nativeFn) {
      def(dateProto, name, function (locales, options) {
        var tz = tzActiveName();
        if (!tz) return nativeFn.call(this, locales, options);
        try {
          return nativeFn.call(this, locales, withTzOptions(options, tz));
        } catch (e) {
          return nativeFn.call(this, locales, options);
        }
      });
    }
    wrapDateLocale('toLocaleString', nativeToLocaleString);
    wrapDateLocale('toLocaleDateString', nativeToLocaleDateString);
    wrapDateLocale('toLocaleTimeString', nativeToLocaleTimeString);

    def(dateProto, 'toString', function () {
      var tz = tzActiveName();
      if (!tz) return nativeToString.call(this);
      var ms = this.getTime();
      if (!isFinite(ms)) return nativeToString.call(this);
      var s = fakeDateString(tz, ms, false);
      return s == null ? nativeToString.call(this) : s;
    });
    def(dateProto, 'toTimeString', function () {
      var tz = tzActiveName();
      if (!tz) return nativeToTimeString.call(this);
      var ms = this.getTime();
      if (!isFinite(ms)) return nativeToTimeString.call(this);
      var s = fakeDateString(tz, ms, true);
      return s == null ? nativeToTimeString.call(this) : s;
    });

    try {
      var WrappedDTF = function (locales, options) {
        var tz = tzActiveName();
        if (!tz) return Reflect.construct(NativeDTF, [locales, options], NativeDTF);
        try {
          return Reflect.construct(NativeDTF, [locales, withTzOptions(options, tz)], NativeDTF);
        } catch (e) {
          return Reflect.construct(NativeDTF, [locales, options], NativeDTF);
        }
      };
      WrappedDTF.prototype = NativeDTF.prototype;
      try {
        // Keep every native static (supportedLocalesOf, …) reachable on the wrapper.
        // Pages call Intl.DateTimeFormat.supportedLocalesOf(...) while loading; a
        // wrapper that drops it throws TypeError and blank-fails the whole app
        // (Yahoo sign-in did exactly that) even when no spoofing is active.
        var statics = Object.getOwnPropertyNames(NativeDTF);
        for (var si = 0; si < statics.length; si++) {
          var sp = statics[si];
          if (sp === 'prototype' || sp === 'length' || sp === 'name' ||
              sp === 'arguments' || sp === 'caller') continue;
          try {
            Object.defineProperty(WrappedDTF, sp, {
              value: NativeDTF[sp],
              configurable: true,
              writable: true
            });
          } catch (e) {}
        }
        try {
          Object.defineProperty(WrappedDTF, 'name', { value: 'DateTimeFormat', configurable: true });
        } catch (e) {}
      } catch (e) {}
      Intl.DateTimeFormat = WrappedDTF;
    } catch (e) {}

    // ---------- navigator: UA / platform / userAgentData ----------
    function uaActive() {
      var c = state.cfg;
      return !!(active() && c && typeof c.ua === 'string' && c.ua);
    }

    function brandObjects(list) {
      var out = [];
      if (!Array.isArray(list)) return out;
      for (var i = 0; i < list.length; i++) {
        var b = list[i];
        if (Array.isArray(b)) out.push({ brand: String(b[0]), version: String(b[1]) });
        else if (b && typeof b === 'object') out.push({ brand: String(b.brand), version: String(b.version) });
      }
      return out;
    }

    function makeUaData(d) {
      var brands = brandObjects(d.brands);
      var hi = d.hi || {};
      var platform = String(d.platform == null ? '' : d.platform);
      var mobile = !!d.mobile;
      var obj = {
        brands: brands,
        mobile: mobile,
        platform: platform,
        getHighEntropyValues: function (hints) {
          var res = {
            architecture: String(hi.architecture == null ? '' : hi.architecture),
            bitness: String(hi.bitness == null ? '' : hi.bitness),
            model: String(hi.model == null ? '' : hi.model),
            platformVersion: String(hi.platformVersion == null ? '' : hi.platformVersion),
            uaFullVersion: String(hi.uaFullVersion == null ? '' : hi.uaFullVersion),
            fullVersionList: brandObjects(hi.fullVersionList),
            brands: brands.slice(),
            mobile: mobile,
            platform: platform
          };
          return Promise.resolve(res);
        }
      };
      return obj;
    }

    function defineNavGetter(name, getter) {
      try {
        Object.defineProperty(nav, name, { get: getter, configurable: true, enumerable: true });
      } catch (e) {
        try {
          var proto = Object.getPrototypeOf(nav);
          Object.defineProperty(proto, name, { get: getter, configurable: true, enumerable: true });
        } catch (e2) {}
      }
    }

    if (nav && navNative) {
      defineNavGetter('userAgent', function () {
        return uaActive() ? state.cfg.ua : navNative.userAgent;
      });
      defineNavGetter('appVersion', function () {
        return uaActive() ? String(state.cfg.ua).replace(/^Mozilla\//, '') : navNative.appVersion;
      });
      defineNavGetter('platform', function () {
        var c = state.cfg;
        if (!uaActive()) return navNative.platform;
        return typeof c.platform === 'string' ? c.platform : navNative.platform;
      });
      defineNavGetter('userAgentData', function () {
        var c = state.cfg;
        if (!uaActive()) return navNative.userAgentData;
        if (c.uaData == null) return undefined;
        return makeUaData(c.uaData);
      });
    }

    // ---------- geolocation ----------
    function installGeolocation() {
      if (!geo || !geoNative) return;
      function fakePos() {
        var c = state.cfg;
        if (!c || !c.loc) return null;
        return {
          coords: {
            latitude: Number(c.loc[0]),
            longitude: Number(c.loc[1]),
            accuracy: 10,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null
          },
          timestamp: Date.now()
        };
      }
      var watchId = 0;
      def(geo, 'getCurrentPosition', function (ok, err, opts) {
        var c = state.cfg;
        if (!active() || !c || !c.loc) return geoNative.get.call(geo, ok, err, opts);
        var pos = fakePos();
        setTimeout(function () {
          try { if (typeof ok === 'function') ok(pos); } catch (e) {}
        }, 0);
      });
      def(geo, 'watchPosition', function (ok, err, opts) {
        var c = state.cfg;
        if (!active() || !c || !c.loc) return geoNative.watch.call(geo, ok, err, opts);
        watchId += 1;
        var id = watchId;
        var pos = fakePos();
        setTimeout(function () {
          try { if (typeof ok === 'function') ok(pos); } catch (e) {}
        }, 0);
        return id;
      });
      def(geo, 'clearWatch', function (id) {
        var c = state.cfg;
        if (!active() || !c || !c.loc) return geoNative.clear.call(geo, id);
        return undefined;
      });
    }
    try { installGeolocation(); } catch (e) {}
    broadcastCfg();
  } catch (e) {}
})();
