import type { GuidesDict } from "./en";

/** Arabic. The provider's own words (**Label**) stay in English, as on their sites. */
const ar: GuidesDict = {
  title: "الأدلة",
  intro:
    "افتح حسابًا مجانيًا لدى مزوّد تخزين، ثم اربطه هنا. يأخذك كل دليل عبر صفحات المزوّد نفسه، خطوة بخطوة.",
  drawnNote:
    "الصور مُعاد رسمها من موقع كل مزوّد كما كان في ديسمبر 2026. قد يتغيّر شكلها مع الوقت، أما أسماء الأزرار والحقول فتبقى غالبًا كما هي.",
  freeLabel: "مجانًا",
  cardLabel: "بطاقة ائتمان",
  timeLabel: "يستغرق نحو",
  stepsCount: "{n} خطوات",
  stepN: "الخطوة {n}",
  openSite: "فتح {name}",
  shotLabel: "لقطة شاشة: {title}",
  connectTitle: "اربطه في أمانة",
  connectBody: "افتح **{storage}**، واضغط **{add}** واملأ ما نسخته:",
  openStorage: "فتح التخزين",
  on: "مفعّل",
  off: "معطّل",
  otherTip:
    "تستخدم خدمة أخرى متوافقة مع S3؟ اجمع منها الأشياء الخمسة نفسها: نقطة الاتصال بـ https، ومنطقتها (`us-east-1` إن لم تكن لها مناطق)، والحاوية، ومعرّف المفتاح، والمفتاح السري. فعّل نمط المسار فقط للخوادم المستضافة ذاتيًا مثل MinIO أو SeaweedFS.",
  agent: {
    name: "كيف يعمل الوكيل",
    summary: "شرح تقني: كيف يعمل agent.js مع لوحة التحكم، وكيف يصل إلى قواعد البيانات والمجلدات على خادمك.",
  },
  providers: {
    b2: {
      name: "Backblaze B2",
      summary: "10 GB مجانًا دائمًا، والتسجيل بالبريد الإلكتروني فقط.",
      intro:
        "Backblaze B2 تخزين منخفض التكلفة متوافق مع S3. أول 10 GB مجانية دائمًا، ولا يحتاج التسجيل إلا بريدًا إلكترونيًا.",
      free: {
        amount: "10 GB دائمًا",
        card: "غير مطلوبة",
        time: "5 دقائق",
        note: "ما فوق 10 GB بسعر 6.95 دولار لكل TB شهريًا. التنزيل مجاني حتى 3 أضعاف ما تخزّنه، وهذا يكفي للاستعادة.",
      },
      steps: {
        account: {
          title: "أنشئ حسابًا مجانيًا",
          points: [
            "افتح صفحة التسجيل واكتب بريدك الإلكتروني.",
            "اضغط **Get Started Free**، ثم افتح الرابط الذي يرسله Backblaze إلى بريدك، في المتصفح نفسه وخلال 15 دقيقة.",
            "اختر كلمة مرور ومنطقة (**Region**)، ووافق على الشروط، واضغط **Create Account**.",
          ],
          warn: "لا يمكن تغيير المنطقة لاحقًا. اختر الأقرب إلى خوادمك: **EU Central** لأوروبا والشرق الأوسط، وإلا **US West** أو **US East** أو **CA East**.",
        },
        bucket: {
          title: "أنشئ حاوية خاصة",
          points: [
            "تحت **B2 Cloud Storage** افتح **Buckets** واضغط **Create a Bucket**. أعطها اسمًا لا يستخدمه أحد غيرك على Backblaze، مثل `emanet-backups-7f3a`: أحرف لاتينية صغيرة وأرقام وشرطات.",
            "أبقِ **Files in Bucket are** على **Private**.",
            "اترك **Object Lock** معطّلًا: إن فُعّل فلن تُحذف النسخ القديمة عند انتهاء مدتها.",
            "اضغط **Create a Bucket**.",
          ],
        },
        endpoint: {
          title: "انسخ نقطة الاتصال",
          points: [
            "تعرض بطاقة الحاوية الجديدة نقطة الاتصال (**Endpoint**)، مثل `s3.eu-central-003.backblazeb2.com`. انسخها.",
          ],
          tip: "المنطقة هي الجزء بين `s3.` و `.backblazeb2.com`، وهنا `eu-central-003`.",
        },
        key: {
          title: "أنشئ مفتاح تطبيق",
          points: [
            "افتح **Application Keys** واضغط **Add a New Application Key**. سمّه مثلًا `emanet`.",
            "في **Allow access to Bucket(s)** اختر حاويتك، وفعّل **Allow List All Bucket Names**.",
            "أبقِ **Type of Access** على **Read and Write**: به تُرفع النسخ وتُفحص وتُحذف.",
            "اترك حقلي البادئة والمدة فارغين واضغط **Create New Key**.",
          ],
          warn: "لا تستخدم **Master Application Key**: فهو لا يعمل مع S3 API.",
        },
        keys: {
          title: "انسخ المفتاحين",
          points: ["**keyID** هو معرّف المفتاح (وليس keyName).", "**applicationKey** هو المفتاح السري."],
          warn: "يعرض Backblaze قيمة applicationKey مرة واحدة فقط. انسخها الآن؛ وإن ضاعت فاحذف المفتاح وأنشئ غيره.",
        },
      },
      values: {
        region: "جزء نقطة الاتصال بين `s3.` و `.backblazeb2.com`. كتابتها تملأ نقطة الاتصال.",
        endpoint: "نقطة اتصال الحاوية (**Endpoint**) مسبوقة بـ `https://`.",
        bucket: "اسم الحاوية.",
        keyId: "**keyID**.",
        secret: "**applicationKey**.",
      },
    },
    s3: {
      name: "Amazon S3",
      summary: "الخطة المجانية: رصيد 100–200 دولار لمدة 6 أشهر. تحتاج بطاقة.",
      intro:
        "Amazon S3 هو أول خدمة لتخزين الكائنات. يمكن لحساب AWS الجديد اختيار الخطة المجانية (**Free plan**): رصيد 100 دولار (حتى 200 دولار) يُصرف على ما تستخدمه، لمدة تصل إلى 6 أشهر.",
      free: {
        amount: "رصيد 100–200 دولار، 6 أشهر",
        card: "مطلوبة",
        time: "20 دقيقة",
        note: "لم يعد لـ S3 تخزين مجاني خاص به: نحو 0.023 دولار لكل GB شهريًا، يُخصم من الرصيد. الخطة المجانية لا تحاسبك أبدًا، لكن بعد 6 أشهر أو عند نفاد الرصيد يُغلق الحساب وتتوقف النسخ. انتقل إلى **Paid plan** قبل ذلك.",
      },
      steps: {
        account: {
          title: "أنشئ حساب AWS",
          points: [
            "افتح صفحة التسجيل واملأ **Root user email address** و **AWS account name**.",
            "اضغط **Verify email address**، واكتب الرمز الذي ترسله AWS إلى بريدك، ثم اختر كلمة مرور المستخدم الجذر.",
          ],
        },
        plan: {
          title: "اختر الخطة المجانية وأكمل التسجيل",
          points: [
            "اختر **Free plan**.",
            "اضغط **Continue**. املأ بيانات الاتصال وبطاقة (تحجز AWS دولارًا واحدًا بضعة أيام للتحقق منها)، وأكّد هاتفك برسالة SMS، واختر **Basic support - Free** واضغط **Complete sign up**.",
          ],
          tip: "يجهز الحساب عادةً خلال دقائق، وأحيانًا حتى 24 ساعة. فعّل MFA للمستخدم الجذر، ولا تستخدمه في العمل اليومي.",
        },
        bucket: {
          title: "أنشئ حاوية",
          points: [
            "افتح **S3** في الكونسول. من الشريط العلوي اختر أقرب منطقة إلى خوادمك، مثل **Europe (Frankfurt)** ورمزها `eu-central-1`.",
            "اضغط **Create bucket**، وأبقِ **General purpose**، واكتب اسمًا لا يستخدمه أحد غيرك على AWS، مثل `emanet-backups-7f3a`.",
            "أبقِ **Block all public access** مفعّلًا و **Bucket Versioning** على **Disable**. اترك التشفير كما هو (SSE-S3).",
            "اضغط **Create bucket**.",
          ],
          tip: "اختياري ويوفّر المال: في تبويب **Management** للحاوية أضف قاعدة lifecycle مع **Delete incomplete multipart uploads** بعد 7 أيام.",
        },
        policy: {
          title: "أنشئ سياسة لهذه الحاوية فقط",
          points: [
            "ابحث عن **IAM**، وافتح **Policies** واضغط **Create policy**.",
            "حوّل **Policy editor** إلى **JSON**.",
            "استبدل كل ما فيه بالسياسة أدناه. اكتب اسم حاويتك أولًا.",
            "اضغط **Next**، وسمّها `EmanetBackups`، واضغط **Create policy**.",
          ],
        },
        user: {
          title: "أنشئ مستخدمًا لأمانة",
          points: [
            "في **IAM** افتح **Users** واضغط **Create user**. سمّه `emanet`، واترك الدخول إلى الكونسول معطّلًا واضغط **Next**.",
            "اختر **Attach policies directly**.",
            "ابحث عن `EmanetBackups` وحدّده.",
            "اضغط **Next**، ثم **Create user**.",
          ],
        },
        accessKey: {
          title: "أنشئ مفتاح وصول",
          points: [
            "افتح المستخدم `emanet`، وانتقل إلى تبويب **Security credentials** واضغط **Create access key**.",
            "اختر **Other** كحالة استخدام.",
            "اضغط **Next**، ثم **Create access key**.",
          ],
        },
        keys: {
          title: "انسخ المفتاحين",
          points: [
            "**Access key** هو معرّف المفتاح.",
            "اضغط **Show** وانسخ **Secret access key**: إنه المفتاح السري.",
            "اضغط **Download .csv file** واحفظه في مدير كلمات المرور.",
          ],
          warn: "تعرض AWS المفتاح السري في هذه الصفحة فقط. لا تُنشئ مفاتيح وصول للمستخدم الجذر أبدًا.",
        },
      },
      policyBucket: "اسم حاويتك",
      policyHint: "يُوضع في السياسة أدناه.",
      values: {
        region: "رمز المنطقة، مثل `eu-central-1`، وليس اسمها «Europe (Frankfurt)». كتابته تملأ نقطة الاتصال.",
        endpoint: "`https://s3.<region>.amazonaws.com`.",
        bucket: "اسم الحاوية.",
        keyId: "**Access key**.",
        secret: "**Secret access key**.",
      },
    },
    r2: {
      name: "Cloudflare R2",
      summary: "10 GB مجانًا كل شهر، والتنزيل مجاني دائمًا. تحتاج بطاقة لتفعيله.",
      intro:
        "Cloudflare R2 تخزين متوافق مع S3 بلا رسوم تنزيل. كل شهر تكون أول 10 GB مخزّنة وملايين الطلبات مجانية.",
      free: {
        amount: "10 GB كل شهر",
        card: "مطلوبة لتفعيل R2",
        time: "10 دقائق",
        note: "ما فوق 10 GB بسعر 0.015 دولار لكل GB شهريًا (0.0185 للاشتراكات التي تبدأ من يناير 2027). التنزيل مجاني دائمًا. فئة التخزين **Standard** وحدها ضمن المجاني.",
      },
      steps: {
        account: {
          title: "أنشئ حسابًا مجانيًا",
          points: [
            "افتح صفحة التسجيل وأدخل بريدك الإلكتروني وكلمة مرور.",
            "اضغط **Create Account**، ثم افتح الرابط الذي ترسله Cloudflare إلى بريدك.",
          ],
        },
        enable: {
          title: "فعّل R2",
          points: [
            "من الشريط الجانبي افتح **Storage & databases** ← **R2 object storage**.",
            "أضف اشتراك R2 وأكمل الدفع. التكلفة 0 دولار ما دمت ضمن المجاني، لكن Cloudflare تطلب بطاقة أو PayPal.",
          ],
          tip: "لن تُنشئ Cloudflare مفاتيح R2 قبل إتمام ذلك.",
        },
        bucket: {
          title: "أنشئ حاوية",
          points: [
            "اضغط **Create bucket** وسمّها، مثل `emanet-backups`.",
            "اترك **Location** على **Automatic**. يعمل النطاق القضائي EU أيضًا، لكن استخدم حينها نقطة اتصال EU.",
            "أبقِ فئة التخزين على **Standard**: فئة Infrequent Access غير مجانية، وتحتفظ بالملفات 30 يومًا على الأقل، وتحاسب على القراءة.",
            "اضغط **Create bucket**.",
          ],
        },
        token: {
          title: "أنشئ رمز API",
          points: [
            "عد إلى **R2 object storage**، وابحث عن **API Tokens** تحت **Account Details** واضغط **Manage**، ثم **Create Account API token**. سمّه `Emanet`.",
            "اختر **Object Read & Write**.",
            "اختر **Apply to specific buckets only** وحدّد حاويتك.",
            "أبقِ TTL على **Forever** واضغط **Create Account API Token**.",
          ],
          tip: "إذا توقف اختبار الاتصال عند فحص الحاوية بخطأ AccessDenied، فأنشئ رمزًا جديدًا بصلاحية **Admin Read & Write**.",
        },
        keys: {
          title: "انسخ المفتاحين ونقطة الاتصال",
          points: [
            "**Access Key ID** هو معرّف المفتاح.",
            "**Secret Access Key** هو المفتاح السري.",
            "انسخ نقطة الاتصال **Default**، أو نقطة EU إن كانت حاويتك في النطاق القضائي EU.",
          ],
          warn: "يُعرض المفتاح السري مرة واحدة فقط. قيمة الرمز فوق المفاتيح غير مطلوبة.",
        },
      },
      values: {
        region: "`auto`. اختيار Cloudflare R2 يملؤها تلقائيًا.",
        endpoint:
          "نقطة اتصال S3 المعروضة مع المفاتيح، وتنتهي بـ `.com`. تعرضها إعدادات الحاوية مع `/<bucket>` في آخرها: لا تكتب هذا الجزء.",
        bucket: "اسم الحاوية.",
        keyId: "**Access Key ID**.",
        secret: "**Secret Access Key**.",
      },
    },
    drive: {
      name: "Google Drive",
      summary: "15 GB مجانًا مع حساب Google، بلا بطاقة. مناسب للنسخ الصغيرة.",
      intro:
        "يستطيع أمانة حفظ النسخ في مجلد داخل Google Drive الخاص بك. تطلب Google إعدادًا بسيطًا لمرة واحدة: مشروعًا مجانيًا لك يسجّل أمانة الدخول من خلاله.",
      free: {
        amount: "15 GB دائمًا",
        card: "غير مطلوبة",
        time: "10 دقائق",
        note: "مساحة 15 GB مشتركة مع Gmail وGoogle Photos، وتزيدها خطة مدفوعة من Google One أو Workspace. للنسخ الكبيرة، أو إن كانت نسختك الوحيدة، فالأنسب حاوية مثل Backblaze B2: أسرع، ومنفصلة عن حسابك الشخصي.",
      },
      steps: {
        project: {
          title: "أنشئ مشروعًا وفعّل Google Drive",
          points: [
            "افتح Google Cloud وسجّل الدخول. من قائمة المشاريع في الأعلى اضغط **New project**، وسمّه `Emanet` واضغط **Create**. تأكد أنه المشروع المحدد.",
            "ابحث عن **Google Drive API** وافتحه.",
            "اضغط **Enable**.",
          ],
        },
        consent: {
          title: "جهّز شاشة تسجيل الدخول",
          points: [
            "افتح **Google Auth Platform** واضغط **Get started**. اكتب `Emanet` اسمًا للتطبيق واختر بريدك.",
            "تحت **Audience** اختر **External**، وأضف بريدك للتواصل، ووافق على السياسة واضغط **Create**.",
            "ثم افتح **Audience** من الشريط الجانبي واضغط **Publish app** حتى تظهر **In production**.",
          ],
          warn: "لا تتجاوز **Publish app**. ما دام التطبيق في وضع **Testing** تُنهي Google تسجيل الدخول بعد 7 أيام وتتوقف نسخك.",
        },
        client: {
          title: "أنشئ العميل",
          points: [
            "افتح **Clients** واضغط **Create client**.",
            "في **Application type** اختر **Web application**، وسمّه `Emanet`.",
            "تحت **Authorized redirect URIs** اضغط **Add URI** والصق العنوان أدناه كما هو تمامًا.",
            "اضغط **Create**.",
          ],
          tip: "لا تقبل Google إلا عناوين `https://` باسم نطاق (أو `http://localhost`). العنوان المكوّن من IP فقط لا يعمل.",
        },
        keys: {
          title: "انسخ Client ID وClient secret",
          points: ["**Client ID** ينتهي بـ `.apps.googleusercontent.com`.", "**Client secret** يبدأ بـ `GOCSPX-`."],
          warn: "تعرض Google المفتاح السري مرة واحدة فقط. إن ضاع، فافتح العميل وأضف مفتاحًا جديدًا.",
        },
      },
      values: {
        folder: "أي اسم. ينشئ أمانة المجلد بنفسه.",
        clientId: "**Client ID**.",
        secret: "**Client secret**.",
        after:
          "اضغط **{save}**، واختر حساب Google، واسمح لأمانة برؤية الملفات التي ينشئها وإدارتها. إن قالت Google إنها لم تتحقق من التطبيق، فهذا مشروعك أنت: اضغط **Advanced** ثم **Go to Emanet**.",
        blocked:
          "هل عرضت Google رسالة **Access blocked** مع **Error 403: access_denied**؟ لا مشكلة في Client ID وClient secret: التطبيق ما زال في وضع **Testing**. في Google Cloud، والمشروع نفسه محدد، افتح **Google Auth Platform** ثم **Audience**، واضغط **Publish app** حتى تظهر **In production**. ثم أعد الربط من أمانة.",
      },
    },
    other: {
      name: "Tigris",
      summary: "5 GB مجانًا دائمًا، بلا بطاقة. يُربط كـ S3 آخر.",
      intro:
        "Tigris تخزين متوافق مع S3، له خطة مجانية لا تنتهي ولا تحتاج بطاقة. في أمانة يُربط كـ **S3 آخر**.",
      free: {
        amount: "5 GB كل شهر",
        card: "غير مطلوبة",
        time: "5 دقائق",
        note: "يشمل كل شهر أيضًا 10,000 عملية كتابة و100,000 عملية قراءة، ولا رسوم على التنزيل. تُرفع النسخ بقطع من 16 MB، كل قطعة عملية كتابة واحدة، فتكفي عمليات الكتابة لأكثر بكثير من 5 GB. مكان جيد لنسخة ثانية من نسخك الاحتياطية.",
      },
      steps: {
        account: {
          title: "أنشئ حسابًا مجانيًا",
          points: [
            "افتح كونسول Tigris وسجّل بحساب Google أو GitHub أو ببريد إلكتروني وكلمة مرور.",
            "اضغط **Sign up**. إن سجّلت بالبريد فافتح الرابط في رسالة **Verify your email**.",
          ],
        },
        bucket: {
          title: "أنشئ حاوية خاصة",
          points: [
            "افتح **Buckets**، واضغط **Create bucket** وأبقِ **Start fresh**. أعطها اسمًا لا يستخدمه أحد غيرك، مثل `emanet-backups-7f3a`.",
            "اترك **Public** معطّلًا لتبقى الحاوية خاصة، و **Enable snapshot** معطّلًا أيضًا.",
            "في **Advanced settings** أبقِ الموقع **Global** والفئة **Standard**.",
            "اضغط **Create bucket**.",
          ],
        },
        key: {
          title: "أنشئ مفتاح وصول للحاوية",
          points: [
            "يفتح Tigris مباشرةً **Set up an access key**. أبقِ **New key** واختر **Read-write access key**.",
            "سمّه `emanet`.",
            "اضغط **Create key**.",
          ],
          tip: "فاتتك تلك الشاشة؟ افتح **Access keys** ← **Create access key**، ثم من **Manage key permissions** ← **Bucket permissions** امنحه **Read-write** على حاويتك.",
        },
        keys: {
          title: "انسخ المفتاحين ونقطة الاتصال",
          points: [
            "**Access key ID** (يبدأ بـ `tid_`) هو معرّف المفتاح.",
            "**Secret access key** (يبدأ بـ `tsec_`) هو المفتاح السري.",
            "**Endpoint URL S3** هي نقطة الاتصال: `https://t3.storage.dev`. وليست نقطة IAM.",
            "**Region** هي `auto`.",
          ],
          warn: "يُعرض المفتاح السري مرة واحدة فقط. إن ضاع فاحذف المفتاح وأنشئ غيره.",
        },
      },
      values: {
        region: "`auto`.",
        endpoint: "**Endpoint URL S3**: `https://t3.storage.dev`.",
        bucket: "اسم الحاوية.",
        keyId: "**Access key ID**.",
        secret: "**Secret access key**.",
      },
    },
  },
};

export default ar;
