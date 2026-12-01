/*
 * Oversight dashboard — talks to the blog API (window.OVERSIGHT_BLOG_API).
 *
 * Every API response is { status, data, messages, code }. The sign-in token is
 * kept in localStorage until it expires (12 hours) or the user signs out.
 * Text from the API is always inserted with textContent, never as HTML.
 */
(function () {
  'use strict';

  var API = String(window.OVERSIGHT_BLOG_API || '').replace(/\/+$/, '');
  var TOKEN_KEY = 'oversight.dashboard.session';

  /* ================================================================ utils */

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') node.textContent = v;
      else if (k === 'class') node.className = v;
      else if (k.indexOf('on') === 0) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) { if (c) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return node;
  }

  var toastTimer;
  function toast(message, kind) {
    var t = $('#toast');
    t.textContent = message;
    t.className = 'toast' + (kind ? ' toast--' + kind : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, kind === 'error' ? 8000 : 5000);
  }

  function showError(id, message) {
    var box = document.getElementById(id);
    box.textContent = message || '';
    box.hidden = !message;
  }

  var dateFmt = new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { dateStyle: 'medium' });
  function formatDate(iso) { try { return dateFmt.format(new Date(iso)); } catch (e) { return ''; } }

  /** ISO (UTC) → value for <input type="datetime-local"> in local time. */
  function toLocalInput(iso) {
    var d = iso ? new Date(iso) : new Date();
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /* ============================================================== session */

  function getSession() {
    try {
      var s = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
      if (s && s.token && new Date(s.expiresAt) > new Date()) return s;
    } catch (e) { /* storage blocked or corrupt */ }
    return null;
  }
  function setSession(s) { try { localStorage.setItem(TOKEN_KEY, JSON.stringify(s)); } catch (e) { /* session-only */ } session = s; }
  function clearSession() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } session = null; }
  var session = getSession();

  /* ================================================================= api */

  function api(method, path, body, isForm) {
    var headers = { Accept: 'application/json' };
    if (session) headers.Authorization = 'Bearer ' + session.token;
    if (body && !isForm) headers['Content-Type'] = 'application/json';

    return fetch(API + path, {
      method: method,
      headers: headers,
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    })
      .catch(function () {
        throw new Error('تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.');
      })
      .then(function (res) {
        return res.json().catch(function () { return { status: false, messages: 'رد غير متوقع من الخادم (' + res.status + ')' }; })
          .then(function (json) {
            if (res.status === 401 && path !== '/api/auth/login') {
              clearSession();
              showLogin('انتهت الجلسة، سجّل الدخول مرة أخرى.');
              throw new Error('انتهت الجلسة');
            }
            if (!res.ok || !json.status) throw new Error(json.messages || 'حدث خطأ');
            return json;
          });
      });
  }

  /* =============================================================== views */

  function showLogin(message) {
    $('#view-app').hidden = true;
    $('#view-login').hidden = false;
    showError('login-error', message);
    $('#login-form [name=email]').focus();
  }

  function showApp() {
    $('#view-login').hidden = true;
    $('#view-app').hidden = false;
    $('#user-name').textContent = session.user.name || session.user.email;
    route();
  }

  $('#login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    var btn = $('button[type=submit]', f);
    showError('login-error', '');
    if (!f.email.value || !f.password.value) return showError('login-error', 'أدخل البريد الإلكتروني وكلمة المرور');
    btn.disabled = true;
    api('POST', '/api/auth/login', { email: f.email.value.trim(), password: f.password.value })
      .then(function (r) {
        setSession({ token: r.data.token, expiresAt: r.data.expiresAt, user: r.data.user });
        f.password.value = '';
        showApp();
      })
      .catch(function (err) { showError('login-error', err.message); })
      .finally(function () { btn.disabled = false; });
  });

  $('#logout').addEventListener('click', function () {
    if (!confirmLeave()) return;
    clearSession();
    location.hash = '';
    showLogin('');
  });

  /* ============================================================== routing */
  // #posts, #posts/new, #posts/12, #stats, #settings

  var tabs = $$('[data-tab]');
  tabs.forEach(function (t) {
    t.addEventListener('click', function () { location.hash = t.getAttribute('data-tab'); });
  });

  var currentHash = null;
  window.addEventListener('hashchange', function () {
    if (dirty && !confirmLeave()) {
      history.replaceState(null, '', currentHash || '#posts');
      return;
    }
    route();
  });

  function route() {
    if (!session) return showLogin('');
    var parts = location.hash.replace(/^#/, '').split('/');
    var tab = ['posts', 'stats', 'settings'].indexOf(parts[0]) >= 0 ? parts[0] : 'posts';
    currentHash = location.hash || '#posts';
    dirty = false;

    tabs.forEach(function (t) { t.setAttribute('aria-selected', String(t.getAttribute('data-tab') === tab)); });
    $$('.panel').forEach(function (p) { p.hidden = p.id !== 'panel-' + tab; });

    if (tab === 'posts') {
      if (parts[1] === 'new') openEditor(null);
      else if (/^\d+$/.test(parts[1] || '')) openEditor(Number(parts[1]));
      else loadPosts();
    } else if (tab === 'stats') loadStats();
    else loadSettings();
  }

  /* =========================================================== post list */

  function loadPosts() {
    $('#editor').hidden = true;
    $('#posts-list-view').hidden = false;
    var list = $('#posts-list');
    list.replaceChildren(el('p', { class: 'muted', text: 'جارٍ التحميل…' }));

    api('GET', '/api/admin/posts')
      .then(function (r) {
        list.replaceChildren();
        if (!r.data.length) {
          list.appendChild(el('div', { class: 'empty' }, [
            el('p', { text: 'لا توجد مقالات بعد.' }),
            el('button', { class: 'btn btn--primary', type: 'button', text: '+ اكتب أول مقال', onclick: function () { location.hash = 'posts/new'; } }),
          ]));
          return;
        }
        r.data.forEach(function (p) {
          var thumb = el('div', { class: 'post-row__thumb' });
          if (p.coverUrl) thumb.style.backgroundImage = 'url("' + encodeURI(p.coverUrl) + '")';
          list.appendChild(el('div', { class: 'post-row' }, [
            thumb,
            el('div', {}, [
              el('p', { class: 'post-row__title', text: p.titleAr }),
              el('p', { class: 'post-row__meta' }, [
                el('span', { class: 'badge ' + (p.isDraft ? 'badge--draft' : 'badge--live'), text: p.isDraft ? 'مسودة' : 'منشور' }),
                el('span', { text: formatDate(p.publishedAt) }),
                el('span', { dir: 'ltr', text: '/blog/' + p.slug }),
              ]),
            ]),
            el('div', { class: 'post-row__actions' }, [
              p.isDraft ? null : el('a', { class: 'btn btn--small btn--ghost', href: '/blog/' + encodeURIComponent(p.slug), target: '_blank', rel: 'noopener', text: 'عرض' }),
              el('button', { class: 'btn btn--small', type: 'button', text: 'تعديل', onclick: function () { location.hash = 'posts/' + p.id; } }),
            ]),
          ]));
        });
      })
      .catch(function (err) { list.replaceChildren(el('p', { class: 'form-error', text: err.message })); });
  }

  $('#new-post').addEventListener('click', function () { location.hash = 'posts/new'; });

  /* ============================================================== editor */

  var form = $('#editor');
  var editingId = null;
  var dirty = false;

  function confirmLeave() {
    return !dirty || window.confirm('لديك تغييرات غير محفوظة. هل تريد المغادرة بدون حفظ؟');
  }
  window.addEventListener('beforeunload', function (e) {
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
  });
  form.addEventListener('input', function () { dirty = true; updateCounts(); });

  function updateCounts() {
    $$('[data-count]', form).forEach(function (c) {
      c.textContent = String(form[c.getAttribute('data-count')].value.length);
    });
  }

  /* ---------- markdown fields (toolbar + preview) ---------- */

  // Same rules as the public site: raw HTML is shown as text, and links/images
  // may only use http(s), mailto, tel or a site path.
  function isSafeUrl(href) {
    var url = String(href).replace(/[\u0000- ]/g, '');
    return !/^[a-z][a-z0-9+.-]*:/i.test(url) || /^(https?|mailto|tel):/i.test(url);
  }
  var renderer = window.marked ? new window.marked.Marked({
    renderer: {
      html: function (token) {
        return String(token.text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      },
    },
    walkTokens: function (token) {
      if ((token.type === 'link' || token.type === 'image') && !isSafeUrl(token.href)) token.href = '#';
    },
  }) : null;

  $$('.md', form).forEach(function (wrap) {
    var name = wrap.getAttribute('data-field');
    var textarea = el('textarea', { name: name, rows: '18', dir: wrap.getAttribute('dir') });
    var preview = el('div', { class: 'md__preview', dir: wrap.getAttribute('dir'), hidden: true });

    function wrapSelection(before, after, placeholder) {
      var s = textarea.selectionStart, e = textarea.selectionEnd;
      var sel = textarea.value.slice(s, e) || placeholder || '';
      textarea.setRangeText(before + sel + (after || ''), s, e, 'end');
      if (!textarea.value.slice(s, e)) textarea.setSelectionRange(s + before.length, s + before.length + sel.length);
      textarea.focus();
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function linePrefix(prefix) {
      var s = textarea.selectionStart;
      var lineStart = textarea.value.lastIndexOf('\n', s - 1) + 1;
      textarea.setRangeText(prefix, lineStart, lineStart, 'end');
      textarea.focus();
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }

    var previewBtn;
    var tools = el('div', { class: 'md__tools' }, [
      el('button', { type: 'button', title: 'عنوان فرعي', text: 'H2', onclick: function () { linePrefix('## '); } }),
      el('button', { type: 'button', title: 'عنوان أصغر', text: 'H3', onclick: function () { linePrefix('### '); } }),
      el('span', { class: 'sep' }),
      el('button', { type: 'button', title: 'غامق', onclick: function () { wrapSelection('**', '**', 'نص غامق'); } }, [el('b', { text: 'B' })]),
      el('button', { type: 'button', title: 'مائل', onclick: function () { wrapSelection('_', '_', 'نص مائل'); } }, [el('i', { text: 'I' })]),
      el('button', { type: 'button', title: 'قائمة', text: '• قائمة', onclick: function () { linePrefix('- '); } }),
      el('button', { type: 'button', title: 'قائمة مرقمة', text: '1. قائمة', onclick: function () { linePrefix('1. '); } }),
      el('button', { type: 'button', title: 'اقتباس', text: '❝', onclick: function () { linePrefix('> '); } }),
      el('button', {
        type: 'button', title: 'رابط', text: '🔗 رابط', onclick: function () {
          var url = window.prompt('الرابط (يبدأ بـ https:// أو /services مثلاً)');
          if (url) wrapSelection('[', '](' + url.trim() + ')', 'نص الرابط');
        },
      }),
      el('button', {
        type: 'button', title: 'إدراج صورة', text: '🖼 صورة', onclick: function () {
          pickImage(function (url) { wrapSelection('![', '](' + url + ')', 'وصف الصورة'); });
        },
      }),
      el('span', { class: 'spacer' }),
      previewBtn = el('button', {
        type: 'button', 'aria-pressed': 'false', text: 'معاينة', onclick: function () {
          var on = preview.hidden;
          preview.hidden = !on;
          textarea.hidden = on;
          previewBtn.setAttribute('aria-pressed', String(on));
          if (on) {
            preview.innerHTML = renderer ? renderer.parse(textarea.value) : '';
            if (!renderer) preview.textContent = textarea.value;
          }
        },
      }),
    ]);
    wrap.appendChild(el('div', { class: 'md__box' }, [tools, textarea, preview]));
    wrap.resetPreview = function () {
      preview.hidden = true; textarea.hidden = false; previewBtn.setAttribute('aria-pressed', 'false');
    };
  });

  /* ---------- images ---------- */

  function pickImage(onUploaded) {
    var input = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif' });
    input.addEventListener('change', function () { if (input.files[0]) uploadImage(input.files[0]).then(onUploaded); });
    input.click();
  }

  function uploadImage(file) {
    if (file.size > 5 * 1024 * 1024) { toast('حجم الصورة أكبر من 5 ميجابايت', 'error'); return Promise.reject(); }
    var data = new FormData();
    data.append('file', file);
    toast('جارٍ رفع الصورة…');
    return api('POST', '/api/admin/uploads', data, true)
      .then(function (r) { toast('تم رفع الصورة'); return r.data.url; })
      .catch(function (err) { toast(err.message, 'error'); throw err; });
  }

  function setCover(url) {
    form.coverUrl.value = url || '';
    var img = $('#cover-img');
    img.hidden = !url;
    if (url) img.src = url; else img.removeAttribute('src');
    $('#cover-empty').hidden = !!url;
    $('#cover-remove').hidden = !url;
  }

  $('#cover-file').addEventListener('change', function (e) {
    var file = e.target.files[0];
    e.target.value = '';
    if (file) uploadImage(file).then(function (url) { setCover(url); dirty = true; });
  });
  $('#cover-remove').addEventListener('click', function () { setCover(''); dirty = true; });

  /* ---------- slug suggestion ---------- */

  var slugTouched = false;
  form.slug.addEventListener('input', function () {
    slugTouched = true;
    form.slug.value = form.slug.value.toLowerCase().replace(/\s+/g, '-');
  });
  form.titleEn.addEventListener('input', function () {
    if (slugTouched || editingId) return;
    form.slug.value = form.titleEn.value.toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '').trim().replace(/[\s-]+/g, '-').slice(0, 80);
  });

  /* ---------- open / save / delete ---------- */

  function fill(p) {
    p = p || {};
    ['titleAr', 'descriptionAr', 'bodyAr', 'titleEn', 'descriptionEn', 'bodyEn', 'slug', 'coverAlt'].forEach(function (k) {
      form[k].value = p[k] || '';
    });
    form.publishedAt.value = toLocalInput(p.publishedAt);
    setCover(p.coverUrl || '');
    $$('.md', form).forEach(function (m) { m.resetPreview(); });
    var details = $('.card--details', form);
    details.open = !!(p.titleEn || p.bodyEn);
    updateCounts();
  }

  function openEditor(id) {
    editingId = id;
    slugTouched = !!id;
    showError('editor-error', '');
    $('#posts-list-view').hidden = true;
    form.hidden = false;
    $('#editor-delete').hidden = !id;
    $('#editor-title').textContent = id ? 'تعديل المقال' : 'مقال جديد';
    $('#editor-status').textContent = '';
    fill(null);
    dirty = false;
    window.scrollTo(0, 0);

    if (!id) { form.titleAr.focus(); return; }
    api('GET', '/api/admin/posts/' + id)
      .then(function (r) {
        fill(r.data);
        dirty = false;
        $('#editor-status').textContent = (r.data.isDraft ? 'مسودة' : 'منشور') + ' — آخر تعديل ' + formatDate(r.data.updatedAt);
      })
      .catch(function (err) { showError('editor-error', err.message); });
  }

  function rebuildMessage(state, isDraft) {
    if (state === 'queued') return ['تم الحفظ. سيتحدث الموقع خلال دقيقتين تقريباً.', null];
    if (state === 'not-needed') return [isDraft ? 'تم حفظ المسودة. لن تظهر في الموقع حتى تنشرها.' : 'تم الحفظ.', null];
    if (state === 'not-configured') return ['تم الحفظ، لكن التحديث التلقائي للموقع غير مفعّل على الخادم بعد (GitHub token).', 'warn'];
    return ['تم الحفظ، لكن تعذّر طلب تحديث الموقع. جرّب "إعادة بناء الموقع الآن" من الإعدادات.', 'warn'];
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var asDraft = (e.submitter && e.submitter.getAttribute('data-draft')) === 'true';
    showError('editor-error', '');

    if (!form.titleAr.value.trim()) return showError('editor-error', 'العنوان العربي مطلوب');
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(form.slug.value)) return showError('editor-error', 'رابط المقال: أحرف إنجليزية صغيرة وأرقام وشرطات فقط، مثل water-leak-detection');
    if (!asDraft && !form.bodyAr.value.trim()) return showError('editor-error', 'اكتب نص المقال العربي قبل النشر');

    var body = {
      slug: form.slug.value,
      isDraft: asDraft,
      publishedAt: form.publishedAt.value ? new Date(form.publishedAt.value).toISOString() : null,
      coverUrl: form.coverUrl.value || null,
      coverAlt: form.coverAlt.value,
      titleAr: form.titleAr.value,
      descriptionAr: form.descriptionAr.value,
      bodyAr: form.bodyAr.value,
      titleEn: form.titleEn.value,
      descriptionEn: form.descriptionEn.value,
      bodyEn: form.bodyEn.value,
    };

    var buttons = $$('button[type=submit]', form);
    buttons.forEach(function (b) { b.disabled = true; });
    api(editingId ? 'PUT' : 'POST', '/api/admin/posts' + (editingId ? '/' + editingId : ''), body)
      .then(function (r) {
        dirty = false;
        var msg = rebuildMessage(r.data.siteRebuild, asDraft);
        toast(msg[0], msg[1]);
        location.hash = 'posts';
      })
      .catch(function (err) { showError('editor-error', err.message); window.scrollTo(0, 0); })
      .finally(function () { buttons.forEach(function (b) { b.disabled = false; }); });
  });

  $('#editor-delete').addEventListener('click', function () {
    if (!editingId || !window.confirm('حذف هذا المقال نهائياً؟ سيختفي من الموقع ولا يمكن التراجع.')) return;
    api('DELETE', '/api/admin/posts/' + editingId)
      .then(function (r) {
        dirty = false;
        var msg = rebuildMessage(r.data.siteRebuild, true);
        toast(r.data.siteRebuild === 'queued' ? 'تم الحذف. سيختفي من الموقع خلال دقيقتين.' : 'تم الحذف. ' + (msg[1] ? msg[0] : ''), msg[1]);
        location.hash = 'posts';
      })
      .catch(function (err) { showError('editor-error', err.message); });
  });

  $('#editor-back').addEventListener('click', function () { location.hash = 'posts'; });

  /* =============================================================== stats */

  var settingsCache = null;
  function getSettings(force) {
    if (settingsCache && !force) return Promise.resolve(settingsCache);
    return api('GET', '/api/admin/settings').then(function (r) { settingsCache = r.data || {}; return settingsCache; });
  }

  /** Normal (non-embed) Looker Studio report link, or null. */
  function cleanLookerUrl(input) {
    try {
      var url = new URL(String(input).trim());
      var okHost = url.hostname === 'lookerstudio.google.com' || url.hostname === 'datastudio.google.com';
      if (url.protocol !== 'https:' || !okHost) return null;
      url.hostname = 'lookerstudio.google.com';
      url.pathname = url.pathname.replace(/^\/u\/\d+(?=\/)/, '').replace(/^\/embed(?=\/)/, '');
      return url.pathname.indexOf('/reporting/') === 0 ? url.toString() : null;
    } catch (e) { return null; }
  }
  function toEmbedUrl(input) {
    var clean = cleanLookerUrl(input);
    if (!clean) return null;
    var url = new URL(clean);
    url.pathname = '/embed' + url.pathname;
    return url.toString();
  }

  /**
   * Every tool opens through Google's own account chooser: the owner picks or
   * signs in to their Google account on accounts.google.com, then lands on the
   * tool. The email (if saved) is filled in for them. No Google password ever
   * passes through this dashboard.
   */
  function viaGoogleSignIn(target, email) {
    var url = 'https://accounts.google.com/AccountChooser?continue=' + encodeURIComponent(target);
    if (email) url += '&Email=' + encodeURIComponent(email);
    return url;
  }

  function googleTools(s) {
    var looker = s.lookerStudioUrl ? cleanLookerUrl(s.lookerStudioUrl) : null;
    var gtm = s.gtmAccountId && s.gtmContainerId;
    return [
      {
        name: 'Google Analytics',
        what: 'عدد الزوار، من أين جاؤوا، وأكثر الصفحات والمقالات قراءة.',
        missing: 'أضف رقم الخاصية',
        direct: !!s.gaPropertyId,
        url: s.gaPropertyId
          ? 'https://analytics.google.com/analytics/web/#/p' + s.gaPropertyId + '/reports/intelligenthome'
          : 'https://analytics.google.com/analytics/web/',
      },
      {
        name: 'Search Console',
        what: 'ماذا يبحث الناس في جوجل ليصلوا إلى الموقع، مرات الظهور والنقرات، وأخطاء الفهرسة.',
        missing: 'اختر نوع الخاصية',
        direct: !!s.searchConsoleProperty,
        url: s.searchConsoleProperty
          ? 'https://search.google.com/search-console/performance/search-analytics?resource_id=' + encodeURIComponent(s.searchConsoleProperty)
          : 'https://search.google.com/search-console',
      },
      {
        name: 'Tag Manager',
        what: 'أكواد التتبع المركبة في الموقع (يستخدمها المطور غالباً).',
        missing: 'أضف رقم الحساب والحاوية',
        direct: !!gtm,
        url: gtm
          ? 'https://tagmanager.google.com/#/container/accounts/' + s.gtmAccountId + '/containers/' + s.gtmContainerId + '/workspaces'
          : 'https://tagmanager.google.com/',
      },
      {
        name: 'Looker Studio',
        what: 'التقرير الذي يجمع بيانات Analytics و Search Console في صفحة واحدة.',
        missing: 'أضف رابط التقرير',
        direct: !!looker,
        url: looker || 'https://lookerstudio.google.com/',
      },
    ];
  }

  var embeddedReport = null;
  function loadStats() {
    getSettings(true)
      .then(function (s) {
        var email = s.googleAccountEmail || '';
        var line = $('#google-account-line');
        line.replaceChildren();
        if (email) {
          line.append('الحساب المحفوظ: ', el('b', { dir: 'ltr', text: email }), ' — ');
          line.appendChild(el('a', { href: '#settings', text: 'تغيير' }));
        } else {
          line.append('لم يُحفظ بريد حساب جوجل بعد — ');
          line.appendChild(el('a', { href: '#settings', text: 'أضفه من الإعدادات' }));
          line.append(' (اختياري، لتعبئته تلقائياً).');
        }

        var tools = $('#google-tools');
        tools.replaceChildren();
        googleTools(s).forEach(function (t) {
          tools.appendChild(el('div', { class: 'tool' }, [
            el('h3', { class: 'tool__name', dir: 'ltr', text: t.name }),
            el('p', { class: 'tool__what', text: t.what }),
            el('p', { class: 'tool__state ' + (t.direct ? 'is-direct' : 'is-general') }, [
              t.direct ? 'يفتح بيانات الموقع مباشرة' : 'يفتح الصفحة الرئيسية للأداة — ',
              t.direct ? null : el('a', { href: '#settings', text: t.missing }),
            ]),
            el('a', {
              class: 'btn btn--primary btn--small tool__open',
              href: viaGoogleSignIn(t.url, email),
              target: '_blank',
              rel: 'noopener',
              text: 'تسجيل الدخول والفتح ↗',
            }),
          ]));
        });

        var looker = s.lookerStudioUrl ? cleanLookerUrl(s.lookerStudioUrl) : null;
        var open = $('#report-open');
        open.hidden = !looker;
        if (looker) open.href = viaGoogleSignIn(looker, email);
        $('#report-hint').hidden = !looker;

        var src = looker ? toEmbedUrl(looker) : null;
        if (src && src === embeddedReport) return;
        embeddedReport = src;
        var body = $('#stats-body');
        body.replaceChildren();
        if (!src) return body.appendChild($('#setup-template').content.cloneNode(true));
        body.appendChild(el('iframe', {
          src: src,
          title: 'تقرير أداء الموقع',
          allowfullscreen: true,
          sandbox: 'allow-storage-access-by-user-activation allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox',
        }));
      })
      .catch(function (err) { $('#google-tools').replaceChildren(el('p', { class: 'form-error', text: err.message })); });
  }

  /* ============================================================ settings */

  var SETTINGS_FIELDS = ['googleAccountEmail', 'gaPropertyId', 'searchConsoleProperty', 'gtmAccountId', 'gtmContainerId', 'lookerStudioUrl'];

  function loadSettings() {
    showError('settings-error', '');
    showError('password-error', '');
    getSettings(true)
      .then(function (s) {
        var f = $('#settings-form');
        SETTINGS_FIELDS.forEach(function (k) { f[k].value = s[k] || ''; });
      })
      .catch(function (err) { showError('settings-error', err.message); });
  }

  $('#settings-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    var body = {};
    SETTINGS_FIELDS.forEach(function (k) { body[k] = f[k].value.trim(); });
    // People often paste "p123456789" or a whole Google address: keep the long number.
    ['gaPropertyId', 'gtmAccountId', 'gtmContainerId'].forEach(function (k) {
      var m = body[k].match(/\d{4,}/);
      if (body[k] && m) body[k] = m[0];
    });

    var problem =
      body.googleAccountEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.googleAccountEmail) ? 'بريد حساب جوجل غير صالح' :
      body.gaPropertyId && !/^\d+$/.test(body.gaPropertyId) ? 'رقم خاصية Google Analytics أرقام فقط' :
      !!body.gtmAccountId !== !!body.gtmContainerId ? 'أدخل رقم حساب Tag Manager ورقم الحاوية معاً' :
      (body.gtmAccountId && !/^\d+$/.test(body.gtmAccountId + body.gtmContainerId)) ? 'أرقام Tag Manager أرقام فقط' :
      body.lookerStudioUrl && !cleanLookerUrl(body.lookerStudioUrl) ? 'الصق رابط تقرير يبدأ بـ https://lookerstudio.google.com/reporting/' :
      '';
    if (problem) return showError('settings-error', problem);
    showError('settings-error', '');

    api('PUT', '/api/admin/settings', body)
      .then(function (r) {
        settingsCache = r.data;
        SETTINGS_FIELDS.forEach(function (k) { f[k].value = r.data[k] || ''; });
        embeddedReport = null;
        toast('تم حفظ الإعدادات');
      })
      .catch(function (err) { showError('settings-error', err.message); });
  });

  $('#password-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    showError('password-error', '');
    if (f.newPassword.value.length < 10) return showError('password-error', 'كلمة المرور الجديدة يجب أن تكون 10 أحرف على الأقل');
    api('POST', '/api/auth/change-password', { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value })
      .then(function () { f.reset(); toast('تم تغيير كلمة المرور'); })
      .catch(function (err) { showError('password-error', err.message); });
  });

  $('#rebuild').addEventListener('click', function (e) {
    var btn = e.target;
    btn.disabled = true;
    api('POST', '/api/admin/posts/rebuild')
      .then(function (r) { var m = rebuildMessage(r.data.siteRebuild, false); toast(r.data.siteRebuild === 'queued' ? 'تم طلب تحديث الموقع.' : m[0], m[1]); })
      .catch(function (err) { toast(err.message, 'error'); })
      .finally(function () { btn.disabled = false; });
  });

  /* ================================================================ start */

  if (!API) {
    document.body.textContent = 'لم يتم ضبط عنوان الخادم (config.js).';
    return;
  }
  if (session) showApp(); else showLogin('');
})();
