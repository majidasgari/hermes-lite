# تسک: نمایش همیشگی سؤال‌های clarify در هرمس لایت (و متن دلخواه برای تک‌جوابه/چندجوابه)

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- تغییرات uncommitted موجود در `src/main.rs`، `ui/app.css`، `ui/app.js` و `ui/index.html` (سوییچ
  `proxyOn`، `tail_rows`، `apply_proxy_with_bypass`) کارِ تسک‌های دیگر است. **دست نزن، برنگردان،
  بازنویسی نکن** (`git checkout` / `reset` نزن).
- فایل‌های `TASK_SPEC_DIALOG_CENTER.md`، `TASK_SPEC_PREVIEW_LOOPBACK_PROXY.md` و
  `TASK_SPEC_PROXY_SWITCH.md` را دست نزن.
- فقط و فقط `ui/app.js` را تغییر بده. هیچ فایل دیگری (CSS، Rust، HTML، README، Cargo) را تغییر نده.
- بیلد/نصب/ری‌استارت نکن (Hermes خودش انجام می‌دهد). `cargo build` نزن.
- `onPermission` را عوض نکن (حالت turbo باید همچنان درخواست‌های اجازهٔ ابزار را خودکار تأیید کند).

## مسئله

سؤال‌هایی که ایجنت با ابزار clarify (یا sudo) از کاربر می‌پرسد در ACP به شکل درخواست
`elicitation/create` می‌رسند و در `ui/app.js` تابع `onElicit(msg)` آن‌ها را به مودال رندر می‌کند.

اما `onElicit` این بلاک را اول تابع دارد:

```js
    const sudo = !!(p._meta && p._meta.hermes === 'sudo');
    if (config.turbo && !sudo) {
      // Same as pressing Skip: the agent carries on without a user answer.
      sendRaw({ jsonrpc: '2.0', id: msg.id, result: { action: 'decline' } });
      return;
    }
```

کاربر `config.turbo = true` دارد؛ نتیجه: **هر سؤال clarify بی‌درنگ decline می‌شود و هیچ مودالی
دیده نمی‌شود** (در `state.db` ابزار clarify پاسخ `skipped` با مدت ۰٫۱ ثانیه ثبت می‌کند). حالت turbo
طبق برچسبش «تأیید خودکار اجازه‌های ابزار بدون پرسش» است، نه «نادیده گرفتن سؤال‌های ایجنت از کاربر».
سد sudo قبلاً مستثنی شده است؛ clarify هم باید همیشه نمایش داده شود.

نکتهٔ دوم: مودال تک‌جوابه (`schema.enum`) فقط دکمه‌های گزینه‌ها را دارد و مسیر «متن دلخواه»
(Other) ندارد، و مودال چندجوابه (`type: 'array'`) هم فقط چک‌باکس دارد. در حالی که clarify tool
همیشه یک مسیر متن آزاد هم می‌دهد (single-select هم می‌تواند متن آزاد بفرستد؛ multi-select هم
می‌تواند یک متن دلخواه کنار گزینه‌های تیک‌خورده داشته باشد).

## قرارداد بسته (دقیقاً همین)

### ۱) حذف decline در turbo

در `onElicit` این چهار خط (بلاک `if (config.turbo && !sudo) { ... }`) **کامل حذف** شوند.
بقیهٔ تابع — از جمله `const sudo = ...` و `const v = ensureView(...)` و ثبت در `v.modals` —
دست‌نخورده بماند. یعنی سؤال‌های clarify و sudo همیشه مودال نشان می‌دهند، با turbo یا بی‌turbo.

### ۲) شاخهٔ تک‌جوابه (`Array.isArray(schema.enum)`)

بعد از `body.appendChild(row);` و قبل از دکمه‌های skip/ok، یک ورودی متنی برای متن دلخواه اضافه کن:

```js
      const custom = document.createElement('input');
      custom.className = 'modal-input';
      custom.type = 'text';
      custom.setAttribute('dir', 'auto');
      custom.placeholder = t('otherAnswer');
      custom.style.marginTop = '8px';
      custom.oninput = () => {
        if (custom.value.trim()) {
          row.querySelectorAll('button').forEach((x) => x.classList.remove('picked'));
          selected = null;
        }
      };
      body.appendChild(custom);
```

و `ok.onclick` شاخهٔ enum چنین شود:

```js
      ok.onclick = () => {
        const typed = custom.value.trim();
        if (selected !== null) finish({ action: 'accept', content: { answer: selected } });
        else if (typed) finish({ action: 'accept', content: { answer: typed } });
      };
```

و در انتهای همین شاخه (بعد از `footer.append(skip, ok);`) یک Enter روی اینپوت اضافه کن:

```js
      custom.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); ok.click(); }
      });
```

### ۳) شاخهٔ چندجوابه (`schema.type === 'array' && ...`)

بعد از `body.appendChild(list);` یک ورودی متن دلخواه اضافه کن:

```js
      const extra = document.createElement('input');
      extra.className = 'modal-input';
      extra.type = 'text';
      extra.setAttribute('dir', 'auto');
      extra.placeholder = t('otherAnswer');
      extra.style.marginTop = '8px';
      body.appendChild(extra);
```

و `ok.onclick` این شاخه چنین شود (گزینه‌های تیک‌خورده + متن دلخواه اگر خالی نبود در آرایه):

```js
      ok.onclick = () => {
        const picked = boxes.filter((b) => b.checked).map((b) => b.value);
        const typed = extra.value.trim();
        if (typed) picked.push(typed);
        finish({ action: 'accept', content: { answer: picked } });
      };
```

و Enter روی `extra` هم مثل بالا `ok.click()` را صدا بزند.

### ۴) کلیدهای i18n

در دیکشنری `I18N.en` کنار `typeAnswer` این کلید اضافه شود:

```js
      otherAnswer: 'Other answer…',
```

در دیکشنری `I18N.fa` کنار `typeAnswer` این کلید اضافه شود:

```js
      otherAnswer: 'متن دلخواه…',
```

(هر دو زبان؛ هیچ کلید دیگری عوض نشود.)

### چیزهایی که نباید عوض شود

- شاخهٔ open-ended (بدون enum و بدون array) همان `input.text` با `typeAnswer` و منطق فعلی است.
- دکمه‌های skip (`decline`) و send و `v.modals` و `hermes_prompt_closed` و notifyها دست‌نخورده.
- ظاهر مودال/کلاس‌ها (`modal-backdrop`، `modal`، `opt-row`، `opt`، `picked`، `modal-input`) همان است؛
  هیچ قاعدهٔ CSS جدیدی اضافه نکن (فاصلهٔ ورودی با `style.marginTop` خودِ کد داده می‌شود).

## پذیرش

1. `git diff ui/app.js` فقط همین تغییرات را نشان دهد (به‌اضافهٔ تغییرات uncommitted قبلی که دست
   نزدی)؛ `git diff --stat` فقط همان چهار فایل قبلی را بدهد و `ui/app.css`/`src/main.rs`/
   `ui/index.html` نسبت به قبل تغییر اضافه نداشته باشند (`git diff ui/app.css | wc -l` صفر نشود
   چون از قبل dirty است؛ فقط مطمئن شو حذف/اضافه‌ای از تو در آن‌ها نیست).
2. در `onElicit` دیگر هیچ ارجاعی به `config.turbo` نباشد:
   `awk '/function onElicit/,/^  }/' ui/app.js | grep -c turbo` باید `0` بدهد.
   و `onPermission` هنوز `config.turbo` را دارد.
3. `grep -n "otherAnswer" ui/app.js` دقیقاً چهار نتیجه بدهد: دو کلید i18n (en و fa) و دو کاربرد
   placeholder (یکی در شاخهٔ enum، یکی در شاخهٔ array).
4. `node --check ui/app.js` سبز (اگر node هست؛ اگر خطای syntax قبلی در فایل بود فقط syntax
   تغییرات خودت را با `node --input-type=module` یا برش بلوک چک کن و در گزارش بنویس).
5. در گزارش پایانی: دیف کامل `ui/app.js` (فقط hunkهای مربوط به همین تسک) و تأیید اینکه هیچ فایل
   دیگری عوض نشده است.
