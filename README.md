# مدار | MADAR

**المعرفة تجمعنا — Knowledge Connects Us**

React + TypeScript + Vite + Tailwind، وSupabase (Auth، Postgres مع RLS، Storage، Realtime، Edge Functions)، وPWA.

## حالة المشروع بصدق

| الجزء | الحالة |
|---|---|
| الجداول والصلاحيات (RLS) | مختبرة على Postgres محلي (PGlite) مع محاكاة لـ auth/storage |
| التسجيل دون إنترنت، الاسترجاع بعد الإغلاق، التقسيم | مختبر آليًا وفي المتصفح (بميكروفون محاكى) |
| منطق المزامنة وخدمة التفريغ | مختبر آليًا بمزود محاكى |
| Google، Magic Link، الرفع، الشات، الإشعارات، المكتبة على Supabase حقيقي | **لم تُختبر بعد**: تحتاج مشروع Supabase |
| Edge Functions | **لم تُنشر ولم تُشغّل** (فُحصت صياغتها فقط) |
| تفريغ حقيقي لمحاضرة عربية/مصرية | **لم يُختبر**: يحتاج مفتاح المزود |
| موبايل حقيقي (Android/iPhone) وإنترنت بطيء وملفات كبيرة | **لم تُختبر** |

**غير منفذ:** Push Notifications من السيرفر (الموجود تنبيه والتطبيق مفتوح)، وضع داكن للتطبيق، Capacitor، لوحة لمدير المنصة لإدارة الحسابات (المتاح: إنشاء المجموعات وتعيين الليدر)، تعديل اسم المادة والإعلان من الواجهة (المتاح: إضافة وحذف).

## ما يعمل بدون إنترنت

يعمل: فتح التطبيق (بعد زيارة سابقة وتسجيل دخول)، تسجيل محاضرة، حفظها، تشغيلها وتنزيلها وحذفها من الجهاز.
لا يعمل: المكتبة، الشات، الإعلانات، البحث، النصوص المفرغة والملخصات، إدارة المجموعة.

التسجيل لا يُضمن استمراره مع قفل الشاشة أو إغلاق المتصفح (خصوصًا على iPhone). يُحفظ الصوت كل 5 ثوانٍ، ومسح بيانات المتصفح يحذف التسجيلات المحلية.

## التشغيل

```powershell
npm install
```

```powershell
npm test
```

انسخ `.env.example` إلى `.env` وضع رابط المشروع والمفتاح العام (publishable/anon)، ثم:

```powershell
npm run dev
```

## إعداد Supabase

1. أنشئ مشروعًا (الخطة المجانية محدودة بمشروعين نشطين؛ قد تحتاج لإيقاف مشروع).
2. اربط المشروع وطبّق الـ migrations:

```powershell
npx supabase login
```

```powershell
npx supabase link --project-ref YOUR_PROJECT_REF
```

```powershell
npx supabase db push
```

3. **Authentication → URL Configuration:** ضع رابط الموقع في Site URL وأضف `http://localhost:5173/**`.
4. **Google:** أنشئ OAuth Client في Google Cloud Console، وأضف رابط الـ callback الظاهر في Supabase (Authentication → Providers → Google).
5. **Magic Link:** البريد الافتراضي في Supabase محدود جدًا ولا يصلح للطلاب؛ أضف SMTP خاصًا (مثل Resend).
6. أسرار الدوال (لا توضع في `.env` الخاص بالواجهة). احفظها في ملف `supabase/functions/.env` (مستثنى من git):

```
GROQ_API_KEY=...
CRON_SECRET=any-long-random-string
APP_ORIGIN=https://your-site.example
```

```powershell
npx supabase secrets set --env-file supabase/functions/.env
```

```powershell
npx supabase functions deploy
```

7. شغّل `supabase/cron.sql` في SQL Editor بعد استبدال `<PROJECT_REF>` و`<CRON_SECRET>` (إعادة المحاولة حتى بدون مستخدم متصل).
8. ادخل مرة إلى التطبيق، ثم اجعل نفسك مدير المنصة من SQL Editor:

```sql
insert into public.platform_admins (user_id)
select id from auth.users where email = 'YOUR_EMAIL';
```

بعدها أعد تحميل التطبيق، أنشئ المجموعة، وأنشئ رابط الدعوة من «إدارة المجموعة».

## مزودو الذكاء الاصطناعي والتكلفة

الأسعار حسب توثيق المزودين في ديسمبر 2026 — راجعها قبل الإطلاق.

| الاستخدام | الافتراضي | ملاحظات |
|---|---|---|
| التفريغ | Groq `whisper-large-v3` | مجاني بحدود **ساعتين صوت يوميًا للمنصة كلها** و25MB للملف؛ المدفوع نحو $0.111 للساعة (`whisper-large-v3-turbo` نحو $0.04). Whisper متعدد اللغات لكن دقته في العامية المصرية تحتاج تجربة. |
| بديل للتفريغ | OpenAI `gpt-transcribe` | `TRANSCRIPTION_PROVIDER=openai` و`OPENAI_API_KEY`؛ بلا طوابع زمنية دقيقة (فقرة لكل 10 دقائق). |
| الملخصات | Groq `openai/gpt-oss-120b` | مجاني بحدود صغيرة؛ المحاضرات الطويلة قد ترجع «محاولات كثيرة». |
| بديل للملخصات | Claude `claude-opus-5-6` | `SUMMARY_PROVIDER=anthropic` و`ANTHROPIC_API_KEY`؛ $4 / $20 لكل مليون توكن، ويتطلب احتفاظ 30 يومًا بالبيانات. مفعّل معه `fallbacks` للتحويل التلقائي عند الرفض. |

تغيير المزود أو الموديل من الأسرار (`TRANSCRIPTION_MODEL`, `SUMMARY_MODEL`) دون تعديل الكود. بدون مفتاح تظهر رسالة «الخدمة لم تُضبط» ولا يُعرض أي نجاح وهمي.

## النشر

`npm run build` ثم انشر مجلد `dist` على أي استضافة ثابتة بـ HTTPS (Cloudflare Pages، Netlify، Vercel) مع توجيه كل المسارات إلى `index.html`، وضع متغيري `VITE_` في إعدادات البناء.

## البنية

```
src/recorder/   التسجيل، التخزين المحلي، المزامنة
src/pages/      الواجهات
src/lib/        الهوية، اللغة، الملفات، Supabase
supabase/migrations/  الجداول، RLS، Storage
supabase/functions/   transcribe, summarize, delete-account (+ Transcription Service في _shared)
scripts/        الشعار وService Worker
tests/          الأمان، التسجيل، المزامنة، التفريغ
```

## GitHub Pages

الموقع المنشور هو محتوى مجلد `docs` على فرع `main`. بعد أي تعديل:

```
npm run build:pages
```

ثم ارفع التغييرات، ومن ضمنها `docs`.
