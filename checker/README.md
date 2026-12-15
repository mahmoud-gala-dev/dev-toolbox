# فاحص الموقع ورحلة المستخدم — site-journey-checker

فاحص مجاني بالكامل مبني على [Playwright](https://playwright.dev) (مفتوح المصدر).
بيفتح موقعك بمتصفح Chromium حقيقي، بيلف على الصفحات، بيمشي رحلة مستخدم، وبيطلّع تقرير HTML واحد فيه:

- لقطة شاشة لكل صفحة ولكل خطوة
- أخطاء الكونسول وأخطاء الجافاسكريبت
- طلبات الشبكة اللي فشلت وردود HTTP من 400 وطالع
- الروابط المكسورة (داخلية وخارجية)
- أزمنة التحميل: TTFB، DOMContentLoaded، load، حجم الصفحة، عدد الملفات

مفيش اشتراك، مفيش تجربة، مفيش كارت، مفيش API key. كل حاجة بتشتغل محليًا أو على GitHub Actions.

## التلات طرق لرحلة المستخدم

| # | الطريقة | الأمر | امتى تستخدمها |
|---|---------|-------|----------------|
| 1 | زحف تلقائي | `node check.mjs --url https://example.com` | فحص سريع من غير أي إعداد |
| 2 | ملف خطوات | `node check.mjs --url https://example.com --steps steps.json` | رحلة ثابتة بتعيدها كل مرة |
| 3 | مسجّل | `node record.mjs --url https://example.com` | تسجّل دوساتك الحقيقية في ملف خطوات |

التقرير واحد في التلاتة: `report/index.html` + `report/shots/*.jpg` + `report/data.json`.

## تشغيل محلي

```bash
cd checker
npm install
npx playwright install chromium

node check.mjs --url https://example.com
node check.mjs --url https://example.com --steps steps.json
node record.mjs --url https://example.com
```

خيارات `check.mjs`:

```
--url            الرابط (مطلوب)
--steps          ملف خطوات JSON (يحوّل للوضع 2)
--max-pages      أقصى عدد صفحات (افتراضي 12)
--max-depth      أقصى عمق للزحف (افتراضي 2)
--external       أقصى عدد روابط خارجية تتفحص (افتراضي 20)
--no-forms       اقفل تجربة النماذج
--out            مجلد التقرير (افتراضي report)
--timeout        مهلة تحميل الصفحة بالمللي ثانية (افتراضي 30000)
```

## شكل ملف الخطوات

```json
{
  "name": "رحلة المستخدم",
  "start": "https://example.com/",
  "steps": [
    { "action": "goto",   "url": "/pricing", "label": "افتح الأسعار" },
    { "action": "click",  "selector": "text=ابدأ" },
    { "action": "fill",   "selector": "input[name=q]", "value": "react" },
    { "action": "press",  "selector": "input[name=q]", "key": "Enter" },
    { "action": "expect", "selector": "main h1" },
    { "action": "wait",   "ms": 800 },
    { "action": "screenshot" }
  ]
}
```

الأكشنز المدعومة: `goto`، `click`، `fill`، `press`، `expect`، `wait`، `screenshot`.
لو خطوة فشلت الرحلة بتقف، إلا لو حطيت `"required": false` على الخطوة.

## على GitHub Actions

`.github/workflows/site-check.yml` بيشتغل بضغطة من تاب Actions وكمان كل يوم اثنين ٦ الصبح UTC:
بيثبّت Chromium، بيشغّل الفاحص، بيرفع التقرير artifact، وبيحفظ `checker/report` في الريبو فبيتنشر
مع الموقع على GitHub Pages على `/checker/report/`. الريبو عام فالدقايق مجانية.

## النماذج

بنجرّب النماذج الآمنة بس: `method="get"`، من غير `password` أو `file` أو `email` أو `tel` أو `hidden`،
وبحقل نص واحد. أي نموذج تاني بيتسجل في التقرير إنه موجود وبنسيبه. اقفلها خالص بـ `--no-forms`.

## الحدود

- مفيش تسجيل فيديو افتراضي (Playwright بيدعمه لو احتجته: `recordVideo`).
- مش بيسجّل دخول لأي حساب ومش بيحل كابتشا.
- مش بديل عن اختبارات الوحدة، ده فحص للرحلة والأخطاء الظاهرة في المتصفح.

## الرخصة

MIT — زي Playwright.
