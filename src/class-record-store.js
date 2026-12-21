(function () {
  'use strict';

  // レベルのキーはすべて文字列。数値のキーは設定と移行済みの印に使います。
  const SETTINGS = 0;
  const STORES = ['records', 'official'];
  const MODES = ['line', 'point', 'special'];
  const SEQUENCE_KEY = /^mode=(line|point|special)&num=(-?[1-9][0-9]*)$/;

  function read(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function readAllRows(tx) {
    return Promise.all(STORES.map((name) => read(tx.objectStore(name).getAll())));
  }

  function sequenceKey(mode, num) {
    return `mode=${mode}&num=${num}`;
  }

  // 連番の途中に空きがあるバックアップも、実際に最初の未クリア面から再開します。
  function firstUnsolved(shapes) {
    const next = {};
    for (const mode of MODES) {
      let num = 1n;
      while (Object.hasOwn(shapes, sequenceKey(mode, num))) {
        num++;
      }
      next[mode] = String(num);
    }
    return next;
  }

  class RecordStore {
    recovered = false;
    #db;
    #generation;
    #pending = new Set();
    #pendingKey;
    #isValid;
    #updateRecord;
    #officialKeys;

    constructor(isValid, updateRecord, officialKeys) {
      this.#isValid = isValid;
      this.#updateRecord = updateRecord;
      this.#officialKeys = officialKeys;
    }

    #store(tx, key, catalog = this.#officialKeys) {
      return tx.objectStore(catalog.has(key) ? 'official' : 'records');
    }

    #toData(rows, settings) {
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
        if (Object.hasOwn(data.steps, key) || Object.hasOwn(data.shapes, key)) {
          throw new SyntaxError('Duplicate level record');
        }
        if (steps !== undefined) {
          data.steps[key] = steps;
        }
        if (shapes !== undefined) {
          data.shapes[key] = shapes;
        }
      }
      if (!this.#isValid(data)) {
        throw new SyntaxError('Invalid save data');
      }
      return data;
    }

    #upgrade(request) {
      const db = request.result;
      const official = db.createObjectStore('official', { keyPath: 'key' });
      // データベースだけが作られた v1 も、新規作成時と同じ手順で初期化します。
      if (!db.objectStoreNames.contains('records')) {
        db.createObjectStore('records', { keyPath: 'key' });
        return;
      }
      const records = request.transaction.objectStore('records');
      // v1 の全件読み込みはこの一度だけ。移動と集計を同じバージョン変更トランザクションで確定します。
      const all = records.getAll();
      all.onsuccess = () => {
        const rows = all.result;
        if (rows.length === 0) return;
        const settings = rows.shift();
        let data;
        try {
          data = this.#toData(rows, settings);
        } catch (error) {
          // 破損時は元の行を一切変更せず、起動時に警告して明示的な復元を受け付けます。
          if (error instanceof SyntaxError) return;
          throw error;
        }
        for (const row of rows) {
          if (this.#officialKeys.has(row.key)) {
            official.put(row);
            records.delete(row.key);
          }
        }
        records.put({ ...settings, catalog: [...this.#officialKeys], next: firstUnsolved(data.shapes) });
      };
    }

    async open(name, signal) {
      this.#db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 2);
        function cancel(error) {
          request.onupgradeneeded = () => request.transaction.abort();
          request.onsuccess = () => request.result.close();
          reject(error);
        }
        const abort = () => cancel(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        request.onupgradeneeded = () => this.#upgrade(request);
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

    #transaction(mode, work, signal) {
      return new Promise((resolve, reject) => {
        const tx = this.#db.transaction(STORES, mode);
        const abort = (error) => {
          reject(error);
          try {
            tx.abort();
          } catch (abortError) {
            // コミット開始後はトランザクションを中止できません。
            if (abortError.name !== 'InvalidStateError') {
              throw abortError;
            }
          }
        };
        const cancel = () => abort(signal.reason);
        signal?.addEventListener('abort', cancel, { once: true });
        tx.oncomplete = () => {
          signal?.removeEventListener('abort', cancel);
          resolve(result);
        };
        tx.onabort = () => {
          signal?.removeEventListener('abort', cancel);
          reject(tx.error ?? new Error('Transaction aborted'));
        };
        // work 内で await するのは、このトランザクション自身のリクエストだけです。
        const result = work(tx);
        result.catch(abort);
      });
    }

    #putAll(tx, data, generation) {
      const settings = {
        key: SETTINGS,
        version: 1,
        lang: data.lang,
        generation,
        catalog: [...this.#officialKeys],
        next: firstUnsolved(data.shapes),
      };
      tx.objectStore('records').put(settings);
      for (const key of new Set([...Object.keys(data.steps), ...Object.keys(data.shapes)])) {
        const steps = Object.hasOwn(data.steps, key) ? data.steps[key] : undefined;
        const shapes = Object.hasOwn(data.shapes, key) ? data.shapes[key] : undefined;
        this.#store(tx, key).put({ key, steps, shapes });
      }
      return settings;
    }

    #checkSettings(settings) {
      if (
        settings?.key !== SETTINGS ||
        settings.version !== 1 ||
        !Array.isArray(settings.catalog) ||
        !settings.catalog.every((key) => typeof key === 'string') ||
        !MODES.every((mode) => typeof settings.next?.[mode] === 'string' && /^[1-9][0-9]*$/.test(settings.next[mode]))
      ) {
        throw new SyntaxError('Invalid settings');
      }
    }

    // 別の版のタブからも、現在の公式面一覧に従って同じ行を読み書きします。
    async #alignCatalog(tx, settings, previous) {
      const changed = [
        ...[...this.#officialKeys].filter((key) => !previous.has(key)),
        ...[...previous].filter((key) => !this.#officialKeys.has(key)),
      ];
      if (changed.length === 0) return;
      const rows = await this.#readKeys(tx, changed, previous);
      this.#toData(rows, settings);
      for (const row of rows) {
        this.#store(tx, row.key).add(row);
        this.#store(tx, row.key, previous).delete(row.key);
      }
      settings.catalog = [...this.#officialKeys];
      tx.objectStore('records').put(settings);
    }

    async #readKeys(tx, keys, catalog) {
      const requests = [];
      for (const key of keys) {
        if (catalog) {
          requests.push(read(this.#store(tx, key, catalog).get(key)));
        } else {
          requests.push(read(tx.objectStore('records').get(key)));
          if (!SEQUENCE_KEY.test(key)) {
            // 公式面の入れ替え後も、作成面と同じキーの記録を見つけます。
            requests.push(read(tx.objectStore('official').get(key)));
          }
        }
      }
      const rows = await Promise.all(requests);
      return rows.filter((row) => row !== undefined);
    }

    async readRows(keys) {
      if (keys.length === 0) return [];
      return this.#transaction('readonly', async (tx) => {
        const rows = await this.#readKeys(tx, [...new Set(keys)]);
        this.#toData(rows, { key: SETTINGS, version: 1 });
        return rows;
      });
    }

    async readStartup(migrate, signal, keys = []) {
      const pending = migrate ? this.#readPending() : [];
      let recovered = false;
      const state = await this.#transaction(
        migrate ? 'readwrite' : 'readonly',
        async (tx) => {
          const records = tx.objectStore('records');
          let settings = await read(records.get(SETTINGS));
          if (!settings && migrate) {
            const counts = await Promise.all(STORES.map((name) => read(tx.objectStore(name).count())));
            if (counts.every((count) => count === 0)) {
              settings = this.#putAll(tx, migrate(), 0);
            }
          }
          this.#checkSettings(settings);
          if (migrate) {
            await this.#alignCatalog(tx, settings, new Set(settings.catalog));
          }
          for (const completion of pending) {
            if (completion?.generation !== settings.generation) continue;
            const { key, shapeKey, record, saveSteps } = completion;
            if (typeof key !== 'string' || typeof shapeKey !== 'string' || typeof saveSteps !== 'boolean') continue;
            if (!this.#isValid({ steps: {}, shapes: { [key]: { [shapeKey]: record } } })) continue;
            const { result } = await this.#update(tx, completion, settings);
            if (result.changed) {
              recovered = true;
            }
          }
          const catalog = new Set(settings.catalog);
          const wanted = new Set([...this.#officialKeys, ...keys]);
          const selectedKeys = [...wanted].filter((key) => !catalog.has(key));
          const [selected, official] = await Promise.all([
            this.#readKeys(tx, selectedKeys, catalog),
            read(tx.objectStore('official').getAll()),
          ]);
          const rows = official.filter((row) => wanted.has(row.key)).concat(selected);
          return { data: this.#toData(rows, settings), next: settings.next, generation: settings.generation };
        },
        signal,
      );
      this.#generation = state.generation;
      if (recovered) {
        this.recovered = true;
      }
      if (pending.length) {
        try {
          sessionStorage.removeItem(this.#pendingKey);
        } catch (error) {
          console.warn('Could not remove pending records', error);
        }
      }
      return state;
    }

    #decodeRows([records, official]) {
      const settings = records.shift();
      this.#checkSettings(settings);
      return this.#toData(records.concat(official), settings);
    }

    async readAll() {
      return this.#decodeRows(await this.#transaction('readonly', readAllRows));
    }

    async readRestoreState() {
      const rows = await this.#transaction('readonly', readAllRows);
      // 旧版のタブからの更新も検出できるよう、復元時だけ保存内容全体を比較します。
      const snapshot = JSON.stringify(rows);
      try {
        return { data: this.#decodeRows(rows), snapshot };
      } catch (error) {
        // 記録が壊れていても、バックアップからの復元は可能にします。
        if (!(error instanceof SyntaxError)) throw error;
        return { data: null, snapshot };
      }
    }

    async replace(data, expectedSnapshot) {
      const generation = crypto.getRandomValues(new Uint32Array(4)).join('-');
      const settings = await this.#transaction('readwrite', async (tx) => {
        // 比較と置き換えの間に別タブの書き込みが入らないよう、同じトランザクションで行います。
        if (expectedSnapshot !== undefined && JSON.stringify(await readAllRows(tx)) !== expectedSnapshot) return null;
        for (const name of STORES) {
          tx.objectStore(name).clear();
        }
        return this.#putAll(tx, data, generation);
      });
      if (settings === null) return null;
      this.#generation = generation;
      return settings.next;
    }

    saveLang(lang) {
      return this.#transaction('readwrite', async (tx) => {
        const records = tx.objectStore('records');
        const settings = await read(records.get(SETTINGS));
        this.#checkSettings(settings);
        records.put({ ...settings, lang });
      });
    }

    async #update(tx, completion, startupSettings) {
      const { key } = completion;
      const records = tx.objectStore('records');
      const settings = startupSettings ?? (await read(records.get(SETTINGS)));
      this.#checkSettings(settings);
      const store = this.#store(tx, key, new Set(settings.catalog));
      const previous = await read(store.get(key));
      if (previous) this.#toData([previous], { key: SETTINGS, version: 1 });
      const row = previous ?? { key };
      const result = this.#updateRecord(row, completion);
      let next = null;
      if (result.changed) {
        store.put(row);
        const match = SEQUENCE_KEY.exec(key);
        if (match && !match[2].startsWith('-')) {
          const [, mode, num] = match;
          if (settings.next[mode] === num) {
            // 先にクリア済みの面を飛ばし、空きがある位置で止めます。
            let following = BigInt(num) + 1n;
            while (true) {
              const followingRow = await read(records.get(sequenceKey(mode, following)));
              if (followingRow === undefined) break;
              this.#toData([followingRow], settings);
              if (followingRow.shapes === undefined) break;
              following++;
            }
            settings.next[mode] = String(following);
            records.put(settings);
          }
          next = settings.next;
        }
      }
      return { row, result, next };
    }

    async updateLevel(completion) {
      const pending = { ...completion, generation: this.#generation };
      this.#pending.add(pending);
      try {
        return await this.#transaction('readwrite', (tx) => this.#update(tx, completion));
      } finally {
        this.#pending.delete(pending);
      }
    }
  }

  window.app.RecordStore = RecordStore;
})();
