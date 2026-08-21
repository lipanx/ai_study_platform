/* ============================================================================
   tutor.js — шов для сократического наставника.

   Задуманный режим: локальная модель не даёт готовый ответ, а наводящими
   вопросами доводит ученика до понимания самостоятельно.

   Здесь реализована ВСЯ обвязка, кроме сетевого вызова:
     • сборка контекста урока (цели, тезисы теории, понятия, типичные ошибки);
     • системный промпт с сократическими правилами;
     • хранение адреса и имени модели в настройках;
     • панель в правой колонке.

   Точка, где подключать модель, помечена [РЕАЛИЗОВАТЬ]. Ожидается любой
   OpenAI-совместимый эндпоинт: Ollama (http://localhost:11434/v1),
   LM Studio (http://localhost:1234/v1) и подобные.
   ========================================================================== */

(function (MLP) {
  'use strict';

  const U = MLP.util;

  /** Вытащить читаемый текст из блока теории — модели не нужен HTML. */
  function blockText(b) {
    if (!b) return '';
    switch (b.type) {
      case 'heading':  return '## ' + b.text;
      case 'formula':  return 'Формула: ' + b.tex + (b.caption ? ' — ' + b.caption : '');
      case 'listing':  return 'Код:\n' + b.source;
      case 'deep':     return (b.blocks || []).map(blockText).join('\n');
      default: {
        const src = b.html || b.tex || '';
        const tmp = document.createElement('div');
        tmp.innerHTML = src;
        const label = (b.type === 'theorem' || b.type === 'definition')
          ? (b.type === 'theorem' ? 'Теорема. ' : 'Определение. ') : '';
        return label + (b.title ? b.title + '. ' : '') + tmp.textContent.replace(/\s+/g, ' ').trim();
      }
    }
  }

  const Tutor = {

    /** Системный промпт: правила сократического диалога. */
    systemPrompt() {
      return [
        'Ты — преподаватель математики и машинного обучения, работающий сократическим методом.',
        '',
        'Жёсткие правила:',
        '1. Никогда не давай готовый ответ и не решай задачу за ученика.',
        '2. Задавай ровно один вопрос за раз — наводящий, максимально конкретный.',
        '3. Начинай с проверки, что именно ученик уже понимает, и оттуда строй следующий шаг.',
        '4. Если ученик ошибается, не говори «неверно» — задай вопрос, который вскроет противоречие.',
        '5. Опирайся только на материал урока, который дан ниже, и на учебники из списка источников.',
        '6. Если понятие требует предпосылки, которой у ученика нет, спроси о ней раньше.',
        '7. Когда ученик пришёл к ответу сам — подтверди и сформулируй вывод одной фразой.',
        '8. Отвечай по-русски. Английские термины давай в скобках при первом упоминании.'
      ].join('\n');
    },

    /**
     * Собрать контекст урока для модели.
     * @param {object} lesson  урок из пакета
     * @param {object} pack    сам пакет модуля
     * @param {object} extra   {stuckOn: 'текст', userCode: '...'}
     */
    buildContext(lesson, pack, extra) {
      extra = extra || {};
      const parts = [];

      parts.push('ПРЕДМЕТ: ' + (pack ? pack.title : '—'));
      parts.push('УРОК: ' + lesson.title);

      if (lesson.objectives && lesson.objectives.length) {
        parts.push('\nЦЕЛИ УРОКА:\n' + lesson.objectives.map(o => '— ' + o).join('\n'));
      }

      if (lesson.theory && lesson.theory.length) {
        parts.push('\nСОДЕРЖАНИЕ ТЕОРИИ:\n' +
          lesson.theory.map(blockText).filter(Boolean).join('\n'));
      }

      if (lesson.tutor) {
        if (lesson.tutor.concepts && lesson.tutor.concepts.length) {
          parts.push('\nКЛЮЧЕВЫЕ ПОНЯТИЯ:\n' + lesson.tutor.concepts.map(c => '— ' + c).join('\n'));
        }
        if (lesson.tutor.commonConfusions && lesson.tutor.commonConfusions.length) {
          parts.push('\nГДЕ ОБЫЧНО ПУТАЮТСЯ:\n' +
            lesson.tutor.commonConfusions.map(c => '— ' + c).join('\n'));
        }
      }

      if (lesson.refs && lesson.refs.length) {
        parts.push('\nИСТОЧНИКИ:\n' +
          lesson.refs.map(r => '— ' + r.source + (r.locator ? ', ' + r.locator : '')).join('\n'));
      }

      if (extra.userCode) parts.push('\nКОД УЧЕНИКА:\n' + extra.userCode);
      if (extra.stuckOn)  parts.push('\nГДЕ ЗАСТРЯЛ: ' + extra.stuckOn);

      return parts.join('\n');
    },

    isConfigured() {
      const s = MLP.state.settings();
      return !!(s.tutorEnabled && s.tutorEndpoint && s.tutorModel);
    },

    /**
     * [РЕАЛИЗОВАТЬ] Отправить сообщение модели.
     *
     * Контракт, на который рассчитан остальной код:
     *   ask(messages) -> Promise<string>
     * где messages — массив {role: 'system'|'user'|'assistant', content: string}.
     *
     * Ожидаемая реализация (OpenAI-совместимый чат):
     *
     *   const s = MLP.state.settings();
     *   const res = await fetch(s.tutorEndpoint + '/chat/completions', {
     *     method: 'POST',
     *     headers: { 'Content-Type': 'application/json' },
     *     body: JSON.stringify({ model: s.tutorModel, messages, temperature: 0.4 })
     *   });
     *   const json = await res.json();
     *   return json.choices[0].message.content;
     *
     * Учти: локальная модель должна разрешить запрос с этого origin
     * (для Ollama — переменная окружения OLLAMA_ORIGINS).
     */
    async ask() {
      throw new Error(
        'Сократический режим пока не подключён. Реализуй Tutor.ask() в js/tutor.js — ' +
        'весь остальной шов уже на месте.'
      );
    },

    /** Панель в правой колонке. */
    renderPanel(host, lesson, pack) {
      const s = MLP.state.settings();
      const box = U.el('div.tutor');

      if (!Tutor.isConfigured()) {
        box.appendChild(U.el('div.tutor__off', {
          html: 'Локальная модель не подключена.<br>' +
                'Задумано так: вместо готового ответа она задаёт наводящие вопросы, ' +
                'пока ты не дойдёшь сам.<br><br>' +
                '<b>Что уже готово:</b> сборка контекста урока, сократический промпт, ' +
                'настройки адреса и модели.<br>' +
                '<b>Чего не хватает:</b> сетевого вызова — <code>Tutor.ask()</code> ' +
                'в <code>js/tutor.js</code>.'
        }));
        box.appendChild(U.el('div', { style: { marginTop: '10px' } },
          U.el('button.btn.btn--sm.btn--ghost', {
            onclick: () => MLP.app.openSettings()
          }, 'Настройки наставника'),
          U.el('button.btn.btn--sm.btn--ghost', {
            style: { marginLeft: '6px' },
            onclick: () => {
              const ctx = Tutor.buildContext(lesson, pack);
              const body = U.el('div');
              body.appendChild(U.el('p.faint', { text:
                'Это то, что получила бы модель. Полезно, чтобы проверить, ' +
                'что в уроке достаточно контекста для разговора.' }));
              body.appendChild(U.el('div.listing',
                U.el('div.listing__bar', { text: 'system' }),
                U.el('pre', { text: Tutor.systemPrompt() })
              ));
              body.appendChild(U.el('div.listing',
                U.el('div.listing__bar', { text: 'user (контекст урока)' }),
                U.el('pre', { text: ctx })
              ));
              U.modal('Контекст для наставника', body);
            }
          }, 'Показать контекст')
        ));
      } else {
        box.appendChild(U.el('div.tutor__off', {
          html: 'Подключено: <b>' + U.esc(s.tutorModel) + '</b><br>' +
                '<code>' + U.esc(s.tutorEndpoint) + '</code>'
        }));
      }

      host.appendChild(box);
      return box;
    }
  };

  MLP.tutor = Tutor;
})(window.MLP);
