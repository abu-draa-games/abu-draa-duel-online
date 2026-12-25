# عزبة أبو دراع — المبارزة أونلاين (نسخة السيرفر)

Developer: Mohamed Alnaghi

نفس اللعبة الأصلية بالظبط (من غير تبسيط ومن غير صوت)، بس مربوطة بسيرفر حقيقي:
حسابات، لاعبين أونلاين حقيقيين، تحديات، وحفظ المجموعة على الحساب.

## التشغيل محليًا

```bash
node server.js        # أو npm start
# افتح http://localhost:3000
```

مفيش أي مكتبات خارجية مطلوبة — Node بس (يُفضّل Node 24 عشان SQLite المدمجة).
`PORT` و`DATA_DIR` اختياريين من البيئة.

## اللي شغال

- **حسابات حقيقية**: تسجيل بالإيميل + اسم المستخدم + كلمة السر، دخول باسم
  المستخدم أو الإيميل، كلمة السر متخزنة مشفّرة (scrypt + salt)، والجلسة في
  كوكي `httpOnly`. الدخول كضيف لسه شغال زي ما هو.
- **لوبي حقيقي**: اللاعبين الأونلاين اللي ظاهرين هم اللي مسجلين وفاتحين
  اللعبة فعلًا (نبضة حضور كل 15 ثانية)، والتحدي بيتبعت للاعب الحقيقي وبيوصله
  قبول/رفض. لما التحدي يتقبل بتدخل ساحة المبارزة — بس المبارزة نفسها لسه
  بتتلعب محليًا ضد محرك اللعبة (مفيش مزامنة حركات لحظية بين الجهازين لسه،
  دي الخطوة الجاية لو عايز مبارزة حقيقية حركة بحركة).
- **حفظ المجموعة** على الحساب: كل ما تحفظ مجموعة أو تختار مجموعة جاهزة
  بتتسجل، وبتتحمل تلقائيًا لما تدخل من أي جهاز.
- **كروت حصرية** لحساب المطوّر بس (الإيميل `mohamedalnaghiii@gmail.com` أو اسم
  المستخدم `Mohamed Alnaghi` بالظبط): 3 آلهة مصرية أصلية (مستوى 10، بينزلوا
  بـ 3 تضحيات) + «المختوم الأبدي» 5 أجزاء — لو جمعت الخمسة في إيدك بتكسب
  فورًا. بيظهروا في آخر تبويب الوحوش في تجهيز الورق، نسخة واحدة من كل كارت،
  والسيرفر بيرفض حفظهم في مجموعة أي حساب تاني. ملحوظة: تأثيرات الآلهة
  الخاصة مكتوبة على الكارت، واللي شغال فعليًا هو قوتهم والتضحيات الثلاثة
  وفوز المختوم.

## التخزين — مهم قبل النشر على Render

- لو فيه `DATABASE_URL` (Postgres) ومكتبة `pg` متثبتة (`npm install pg`)
  الحسابات بتتخزن في Postgres وبتعيش على طول. ده الاختيار الصح للنشر.
- من غيره بيستخدم SQLite مدمجة في ملف `data.sqlite` (أو `data.json` على
  Node قديمة). **على Render المجاني نظام الملفات مؤقت**: كل إعادة تشغيل أو
  نشر جديد بيمسح الملف، يعني الحسابات والمجموعات بتضيع. للتجربة ماشي،
  للعب الحقيقي مع صحابك حط قاعدة Postgres مجانية (Render Postgres أو Neon)
  وحط رابطها في `DATABASE_URL` وغيّر أمر البناء لـ `npm install pg`
  (مكتوب كتعليق في `render.yaml`).

`render.yaml` جاهز: خدمة ويب مجانية في فرانكفورت، من غير خطوة بناء.

## الـ API

| الطلب | الوصف |
|---|---|
| `POST /api/register` | `{email, username, password}` → حساب + جلسة |
| `POST /api/login` | `{username أو email, password}` |
| `POST /api/logout` | إنهاء الجلسة |
| `GET /api/me` | حسابي (وفيه `exclusive`) |
| `POST /api/heartbeat` | نبضة حضور `{status: "online"\|"duel"}` |
| `GET /api/online` | اللاعبين الأونلاين دلوقتي |
| `POST /api/deck` / `GET /api/deck` | حفظ/جلب المجموعة |
| `POST /api/challenge` | `{to: "اسم اللاعب"}` |
| `GET /api/challenges` | التحديات اللي جايالي واللي بعتها |
| `POST /api/challenge/respond` | `{id, accept}` |
| `GET /healthz` | حالة السيرفر ونوع التخزين |

## الملفات

- `server.js` — السيرفر والـ API (مكتبات Node المدمجة بس)
- `db.js` — التخزين: Postgres اختياري، وإلا SQLite مدمجة، وإلا JSON
- `public/index.html` — اللعبة الأصلية كما هي + خانة إيميل ونصوص التضحية
- `public/online.js` — ربط اللعبة بالسيرفر + الكروت الحصرية


## Synced 1v1 duels (v1.1.0)
Challenge accept creates ONE authoritative match on the server (`duel.js`):
both players join the same match, decks are taken from each player's screen
at challenge/accept, and every summon/set/spell/trap/attack/phase/end-turn
is validated and applied server-side. Clients poll `/api/match/current`
(700ms) and render their perspective (opponent hand/face-down cards hidden);
actions go to `/api/match/action`. Only the current player can act.
Disconnect >60s forfeits; exit forfeits; rematch needs both votes and swaps
who starts. Exclusive god/sealed cards work for Mohamed's account only.
Matches are in-memory on the single Render instance (accounts/decks persist
in Postgres). Test: `node test-duel.js` (two simulated accounts, several
turns, mirror-state assertions).

## Trap choice + animation dedup (v1.2.0)
When an attack is declared against a face-down trap, resolution pauses:
the trap owner is asked once (تفعيل الفخ / لا, trap card shown, 20s countdown;
timeout = لا and the trap stays face-down and hidden). Online this is a
server `pendingTrap` state (`trapResponse` action, only the owner can answer,
duplicate/late answers rejected, one prompt per attack); in AI mode the same
prompt pauses the AI battle. Declining keeps the trap set for a later attack.
Animations are deduped per match event/version (`matchId:version`): polling
the same state never replays attack/trap/damage/hologram effects, and each
monster's attack is declared exactly once. Tests: `node test-trap.js`
(activate/decline/timeout/duplicate/AI prompt/animation dedup) plus
`node test-duel.js`.

## Exclusive cards & Mohamed's private decks (v1.3.0)
- God/sealed card art lives in `private-assets/exclusive/` (NOT public) and is
  served only via the authenticated `/api/exclusive/cards/<id>.webp` route to
  the exclusive account (opponent sees it only once revealed face-up in duel).
- Two private ready decks, exclusive account only: «مجموعة محمد الخاصة ⭐»
  (gods + sealed + strongest rare monsters) and «مجموعة إكسوديا 🧩»
  (fast assembly ~2-3 turns: e001 search 2, e002 draw 3, e003 recover 2,
  e004 search 1 + draw 2 — exclusive spells, Mohamed only).

## v1.4.1 — exclusive leak fix

Logout/guest/account-switch on the same device no longer inherit Mohamed's private decks or exclusive cards. Root cause: logout buttons were bound to the original `doLogout` function object, so the online wrapper (clearing account/specialDecks/session) never ran. Client now intercepts logout + guest in capture phase, purges exclusive deck/draft/DOM, blocks late auto-login overriding guest, and the server strips exclusive ids/private names from non-exclusive saved decks. Regression: `node test-leak.js`.


## v1.4.2 — Exodia deck auto-update

A saved private deck (old slow «مجموعة إكسوديا 🧩» included) auto-updates to the current fast version on login/`/api/me`, on save, when selected in the builder, and before AI/online duels (server also replaces an old Exodia deck sent with a challenge). The builder button reads «مجموعة إكسوديا 🧩 ⚡ سريعة» and a message tells Mohamed to activate search/draw spells from hand in M1/M2, not set them. Discard mode protects sealed parts/engine spells. Regression: `node test-exodia-actual.js` (full synced duels: median assembly turn 2, 66% by turn 3; saved old deck migrates to e004×3).

## v1.5.0 — Sealed One completion cinematic

أول ما محمد يجمع أجزاء المختوم الأبدي الخمسة: سينمائية كاملة الشاشة ~7.2 ثانية
(مرة واحدة بس، من غير صوت، أونلاين وضد AI): الأجزاء الخمسة تطير وتتجمع،
الوحش المكتمل يطلع عملاق، السلاسل تهتز وتتكسر بشظايا وانفجار نور
(«انكسر الختم!»)، وبعدين هجوم بقبضة نار والنار تملأ الشاشة — عند الخصم
أكبر وفي وشه («نار المختوم الأبدي!») — وبعدها شاشة الفوز. السيرفر بيبعت
حدث `sealedWin` للاتنين بمنظور كل واحد، وصورة الوحش المكتمل
`private-assets/exclusive/xfull.webp` بتتقدم من الراوت المحمي بس.
