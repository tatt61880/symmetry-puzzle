(function () {
  'use strict';

  // レベルのキーはすべて文字列。数値のキーは設定と移行済みの印に使います。
  const SETTINGS = 0;

  function putAll(store, data, generation) {
    store.put({ key: SETTINGS, version: 1, lang: data.lang, generation });
    const keys = new Set([...Object.keys(data.steps), ...Object.keys(data.shapes)]);
    for (const key of keys) {
      const steps = Object.hasOwn(data.steps, key) ? data.steps[key] : undefined;
      const shapes = Object.hasOwn(data.shapes, key) ? data.shapes[key] : undefined;
      store.put({ key, steps, shapes });
    }
  }

  function toData(rows, settings) {
    if (settings?.key !== SETTINGS || settings.version !== 1) {
      throw new SyntaxError('Invalid settings');
    }
    const data = { version: 1, steps: Object.create(null), shapes: Object.create(null) };
    if (settings.lang !== undefined) {
      data.lang = settings.lang;
    }
    for (const { key, steps, shapes } of rows) {
      if (typeof key !== 'string' || (steps === undefined && shapes === undefined)) {
        throw new SyntaxError('Invalid level record');
      }
      if (steps !== undefined) {
        data.steps[key] = steps;
      }
      if (shapes !== undefined) {
        data.shapes[key] = shapes;
      }
    }
    return data;
  }

  class RecordStore {
    recovered = false;
    #db;
    #generation;
    #pending = new Set();
    #pendingKey;
    #isValid;
    #updateRecord;

    constructor(isValid, updateRecord) {
      this.#isValid = isValid;
      this.#updateRecord = updateRecord;
    }

    async open(name, signal) {
      this.#db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        function cancel(error) {
          request.onupgradeneeded = () => request.transaction.abort();
          request.onsuccess = () => request.result.close();
          reject(error);
        }
        const abort = () => cancel(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        request.onupgradeneeded = () => request.result.createObjectStore('records', { keyPath: 'key' });
        request.onerror = () => {
          signal.removeEventListener('abort', abort);
          reject(request.error);
        };
        request.onblocked = () => {
          signal.removeEventListener('abort', abort);
          cancel(new Error('Database upgrade blocked'));
        };
        request.onsuccess = () => {
          signal.removeEventListener('abort', abort);
          const db = request.result;
          db.onversionchange = () => db.close();
          resolve(db);
        };
      });
      this.#pendingKey = name + '-pending';
      window.addEventListener('pagehide', () => {
        if (!this.#pending.size) return;
        // ページを閉じると読み取り後の書き込みが実行されないことがあります。
        // 再読み込みに備え、未確定のクリアだけをこのタブで一時的に保持します。
        try {
          sessionStorage.setItem(this.#pendingKey, JSON.stringify([...this.#pending]));
        } catch (error) {
          console.warn('Could not keep pending records', error);
        }
      });
    }

    #readPending() {
      try {
        const pending = JSON.parse(sessionStorage.getItem(this.#pendingKey));
        if (Array.isArray(pending)) return pending;
      } catch (error) {
        console.warn('Could not read pending records', error);
      }
      return [];
    }

    // 読み取った結果に応じた書き込みも同じトランザクションで行い、確定するまで待ちます。
    #transaction(mode, start, onRead, signal) {
      return new Promise((resolve, reject) => {
        const tx = this.#db.transaction('records', mode);
        const store = tx.objectStore('records');
        let result;
        let failure;
        const cancel = () => {
          reject(signal.reason);
          try {
            tx.abort();
          } catch (error) {
            // コミット開始後はトランザクションを中止できません。
            if (error.name !== 'InvalidStateError') {
              throw error;
            }
          }
        };
        signal?.addEventListener('abort', cancel, { once: true });
        tx.oncomplete = () => {
          signal?.removeEventListener('abort', cancel);
          resolve(result);
        };
        tx.onabort = () => {
          signal?.removeEventListener('abort', cancel);
          reject(failure ?? tx.error ?? new Error('Transaction aborted'));
        };

        function abort(error) {
          failure = error;
          tx.abort();
        }

        try {
          const request = start(store);
          if (onRead) {
            request.onsuccess = () => {
              try {
                result = onRead(store, request.result);
              } catch (error) {
                abort(error);
              }
            };
          }
        } catch (error) {
          abort(error);
        }
      });
    }

    async readAll(migrate, signal) {
      const pending = migrate ? this.#readPending() : [];
      const records = await this.#transaction(
        migrate ? 'readwrite' : 'readonly',
        (store) => store.getAll(),
        (store, rows) => {
          // 初回起動が複数タブで重なっても、移行は一度だけです。
          if (rows.length === 0 && migrate) {
            const data = migrate();
            this.#generation = 0;
            putAll(store, data, this.#generation);
            return data;
          }
          const settings = rows.shift();
          const data = toData(rows, settings);
          if (!this.#isValid(data)) {
            throw new SyntaxError('Invalid save data');
          }
          this.#generation = settings.generation;
          for (const completion of pending) {
            if (completion?.generation === this.#generation) this.#recover(store, data, completion);
          }
          return data;
        },
        signal,
      );
      if (pending.length) {
        try {
          sessionStorage.removeItem(this.#pendingKey);
        } catch (error) {
          console.warn('Could not remove pending records', error);
        }
      }
      return records;
    }

    #recover(store, data, completion) {
      const { key, shapeKey, record, saveSteps } = completion;
      if (typeof key !== 'string' || typeof shapeKey !== 'string' || typeof saveSteps !== 'boolean') return;
      if (!this.#isValid({ steps: {}, shapes: { [key]: { [shapeKey]: record } } })) return;
      const row = { key, steps: data.steps[key], shapes: data.shapes[key] };
      if (!this.#updateRecord(row, completion).changed) return;
      store.put(row);
      if (row.steps !== undefined) {
        data.steps[key] = row.steps;
      }
      data.shapes[key] = row.shapes;
      this.recovered = true;
    }

    async replace(data) {
      // 復元前に別タブで保留された記録は引き継ぎません。
      const generation = crypto.getRandomValues(new Uint32Array(4)).join('-');
      await this.#transaction('readwrite', (store) => {
        store.clear();
        putAll(store, data, generation);
      });
      this.#generation = generation;
    }

    saveLang(lang) {
      return this.#transaction(
        'readwrite',
        (store) => store.get(SETTINGS),
        (store, settings) => store.put({ ...settings, lang }),
      );
    }

    async updateLevel(completion) {
      const { key } = completion;
      const pending = { ...completion, generation: this.#generation };
      this.#pending.add(pending);
      try {
        return await this.#transaction(
          'readwrite',
          (store) => store.get(key),
          (store, row = { key }) => {
            const result = this.#updateRecord(row, completion);
            if (result.changed) {
              store.put(row);
            }
            return { row, result };
          },
        );
      } finally {
        this.#pending.delete(pending);
      }
    }
  }

  window.app.RecordStore = RecordStore;
})();
