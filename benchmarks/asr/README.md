# قياس دقة التفريغ على محاضراتك

## تجهيز البيانات (مجلدا `audio/` و`ref/` لا يُرفعان إلى git)
- 3–5 محاضرات مختلفة (مادة، محاضر، جودة تسجيل).
- `reference`: ما قيل حرفياً، يكتبه أو يراجعه إنسان **وهو يسمع**. لا تبدأ من مخرجات أحد المحركات المقارَنة إلا بعد مراجعة كل كلمة (وإلا انحاز القياس له).
  المصطلحات بالإنجليزية، والأرقام والوحدات كما نُطقت، والتكرار وإعادة البدء تبقى.
- `terms`: مصطلح طبي في كل سطر (المصطلحات التي قيلت فعلاً).
- `context`: نص ملفات الطالب (منه وحده تأتي المفردات المتوقعة لكل المحركات، لا من المرجع).
- `sampleReference`: مرجع أول 180 ثانية، للتجربة الرخيصة قبل المقارنة الكاملة.

## التشغيل (يلزم ffmpeg وNode 20+)
```bash
cp manifest.example.json manifest.json
# 1) عينة قصيرة
GEMINI_API_KEY=... npm run asr:eval -- --manifest benchmarks/asr/manifest.json --engines app,gemini-transcribe --limit-secs 180
# 2) المقارنة الكاملة (أضف مفاتيح ما تريد فقط)
npm run asr:eval -- --manifest benchmarks/asr/manifest.json --engines app,gemini-transcribe,openai,mai,scribe_v2,scribe_v2_medical,scribe_v3
# 3) المعالجة والتقطيع (غيّر عاملاً واحداً كل مرة)
... --engines app --prep raw        # ثم dsp · denoise · dsp+denoise
... --engines app --no-vad --overlap-secs 2
... --engines app --chunk-secs 180
# 4) التحقق الصوتي الانتقائي (تجربة، لا يطبّق أي تصحيح)
... --engines app --verify
# 5) نماذج محلية (Jais-ASR / ArAZN): فرّغ على جهازك إلى مجلد <id>.txt ثم
... --engines app --hyp jais=out/jais
```

## مقارنة محرّكي Lite (v4.00)
```bash
# نفس المحاضرة ونفس المرجع، محرّك Lite واحد في كل صف
GEMINI_API_KEY=... npm run asr:eval -- --manifest benchmarks/asr/manifest.json --engines lite-3.1,lite-3.5
# ونفس الأمر بدون وصف التسجيل، لمعرفة هل الوصف يفيد
GEMINI_API_KEY=... npm run asr:eval -- --manifest benchmarks/asr/manifest.json --engines lite-3.1,lite-3.5 --no-lite-context --out asr-results-no-context
# تأثير مرشحات الصوت: أعد التشغيل مع --prep raw ثم --prep dsp
```
- عمود المحرك يبقى `lite-3.1` أو `lite-3.5`، لكن لو دخل التفريغ في تكرار أو انشغل الخادم قد يرد موديل Flash على مقطع: اقرأ `model` في `results.json`.
- خطوة التصحيح الطبي بعد التفريغ تعمل في الصفين.

## قراءة النتائج
- `app` هو محرك التطبيق نفسه؛ الفرق الوحيد أن الضغط والمرشحات بـ ffmpeg (تقريب لسلسلة WebAudio) وليس بالهاتف، فزمن الضغط والرفع لا يمثل الهاتف.
- لا تعتمد محركاً أو معالجة إلا إذا تحسّن **F1 المصطلحات والأرقام** على أغلب المحاضرات دون زيادة الحذف أو الزمن. WER وحده يضلل مع المزج اللغوي.
- شغّل كل إعداد مرتين: مخرجات النماذج تتغير بين مرة وأخرى، والفرق الأصغر من هذا التغير ليس تحسناً.
- التحقق الانتقائي يستحق أن يُبنى داخل التطبيق فقط إذا كان «second right» أعلى بوضوح من «first right».
- التكلفة تقديرية من أسعار القائمة.
