(function () {
  'use strict';
  const isBrowser = typeof window !== 'undefined';

  let app = {};
  if (isBrowser) {
    app = window.app;
    if (app?.savedata) return;
  } else {
    app.Level = require('./class-level.js');
  }

  console.assert(app?.Level !== undefined);

  const STORAGE_KEY = 'tatt61880-symmetry-puzzle';

  const maxReplaySteps = 9999;

  // 上限以内の記録は従来どおり手順の文字列、上限を超えた記録は手数のみ保存します。
  function getRecordSteps(record) {
    return typeof record === 'string' ? record.length : record;
  }

  function isBetterRecord(previous, steps) {
    return previous === undefined || steps < getRecordSteps(previous);
  }

  function createRecord(level, replay) {
    return replay.length > maxReplaySteps ? replay.length : level.toSourceReplay(replay);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isValidBackup(data) {
    if (!isObject(data) || !isObject(data.steps) || !isObject(data.shapes)) return false;
    if (data.version !== undefined && data.version !== 1 && data.version !== 2) return false;
    if (data.lang !== undefined && data.lang !== 'ja' && data.lang !== 'en') return false;

    function isRecord(record) {
      if (typeof record === 'string') return !/[^0-4]/.test(record);
      return Number.isSafeInteger(record) && record >= 0;
    }

    if (!Object.values(data.steps).every(isRecord)) return false;
    for (const shapes of Object.values(data.shapes)) {
      if (!isObject(shapes)) return false;
      for (const [shape, record] of Object.entries(shapes)) {
        if (!shape.includes('#') || !/^[#0]+(?:-[#0]+)*$/.test(shape) || !isRecord(record)) return false;
      }
    }
    return true;
  }

  function readLegacyData() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return { version: 1, steps: {}, shapes: {} };
    const stored = JSON.parse(raw);
    // 旧形式では version・steps・shapes が省略されていることがあります。
    const data = { steps: {}, shapes: {}, ...stored };
    if (!isObject(stored) || !isValidBackup(data)) {
      throw new SyntaxError('Invalid save data');
    }
    data.version = 1;
    return data;
  }

  function getBestSteps(steps, shapes) {
    if (steps !== undefined) return getRecordSteps(steps);
    let best = null;
    for (const record of Object.values(shapes ?? {})) {
      const count = getRecordSteps(record);
      if (best === null || count < best) {
        best = count;
      }
    }
    return best;
  }

  function updateRecord(row, { shapeKey, record, saveSteps }) {
    const previous = row.shapes?.[shapeKey];
    const highestScorePrev = getBestSteps(row.steps, row.shapes);
    const steps = getRecordSteps(record);
    // 手数がなく形状だけが残る旧記録でも、最短手数を悪化させません。
    const updateSteps = saveSteps && (highestScorePrev === null || steps < highestScorePrev);
    const updateShape = isBetterRecord(previous, steps);
    if (updateSteps) {
      row.steps = record;
    }
    if (updateShape) {
      row.shapes = { ...row.shapes, [shapeKey]: record };
    }
    return { highestScorePrev, isNewShape: previous === undefined, changed: updateSteps || updateShape };
  }

  class Savedata {
    data = { version: 1, steps: {}, shapes: {} };
    loadError = null;
    #store;
    #channel;
    #pendingLang;

    async init(timeoutMs = 5000) {
      this.#store = new app.RecordStore(isValidBackup, updateRecord);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        await this.#store.open(STORAGE_KEY, controller.signal);
        this.data = await this.#store.readAll(() => {
          // 移行の書き込みに失敗しても、読み込めた記録は表示・バックアップできます。
          this.data = readLegacyData();
          return this.data;
        }, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) {
          // 遅れて届いた記録で、このセッションのプレイ内容を上書きしません。
          this.loadError = 'timeout';
        } else {
          this.loadError = error instanceof SyntaxError ? 'invalid' : 'unavailable';
        }
        console.warn('Could not load saved records', error);
      } finally {
        clearTimeout(timer);
      }

      try {
        this.#channel = new BroadcastChannel(STORAGE_KEY);
        this.#channel.onmessage = () => this.#refresh();
        if (this.#store.recovered) this.#channel.postMessage(null);
      } catch (error) {
        console.warn('Could not subscribe to record updates', error);
      }
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) this.#refresh();
      });
    }

    async #refresh() {
      if (this.loadError === 'timeout') return;
      try {
        const data = await this.#store.readAll();
        data.lang = this.#pendingLang ?? data.lang ?? this.data.lang;
        this.data = data;
        this.loadError = null;
        this.onchange?.();
      } catch (error) {
        console.warn('Could not refresh saved records', error);
      }
    }

    getBackupData() {
      return this.data;
    }

    async readBackup() {
      const data = this.loadError ? this.data : await this.#store.readAll();
      return this.createBackup(data);
    }

    createBackup(data = this.data) {
      const date = new Date();
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return { yyyymmdd: year + month + day, backupData: data };
    }

    async restoreBackupData(data) {
      if (!isValidBackup(data)) return false;
      const restored = { ...data, version: 1 };
      if (restored.lang === undefined && this.data.lang !== undefined) {
        restored.lang = this.data.lang;
      }
      // 保存に失敗したときは、プレイ中の記録も元のままにします。
      if (isBrowser) {
        await this.#store.replace(restored);
        this.#channel?.postMessage(null);
      }
      this.loadError = null;
      this.data = restored;
      return true;
    }

    async saveLang(lang) {
      this.data.lang = lang;
      if (!isBrowser || this.loadError) return;
      this.#pendingLang = lang;
      try {
        await this.#store.saveLang(lang);
        this.#channel?.postMessage(null);
      } catch (error) {
        console.warn('Could not save language preference', error);
      } finally {
        if (this.#pendingLang === lang) {
          this.#pendingLang = undefined;
        }
      }
    }

    getLang() {
      return this.data.lang;
    }

    #saveBest(records, key, level, replay) {
      if (!isBetterRecord(records[key], replay.length)) return false;
      records[key] = createRecord(level, replay);
      return true;
    }

    async saveCompletion(level, targetShape, replay, seqNum = null) {
      // 保存中にリトライやレベル移動があっても、完成時の盤面の向きで記録します。
      const key = this.#getLevelKey(level, seqNum);
      const shapeKey = level.toSourceShape(targetShape);
      const record = createRecord(level, replay);
      const saveSteps = level.getBestStep() !== undefined;
      const completion = { key, shapeKey, record, saveSteps };
      let row;
      let result;
      if (this.loadError || !isBrowser) {
        // 読み込めなかった元データは、明示的に復元するまで上書きしません。
        row = { steps: this.data.steps[key], shapes: this.data.shapes[key] };
        result = updateRecord(row, completion);
      } else {
        // 別タブの更新も含む最新の記録と比較し、手数と形状をまとめて保存します。
        ({ row, result } = await this.#store.updateLevel(completion));
        if (result.changed) this.#channel?.postMessage(null);
      }
      if (row.steps === undefined) {
        delete this.data.steps[key];
      } else {
        this.data.steps[key] = row.steps;
      }
      this.data.shapes[key] = row.shapes;
      return result;
    }

    // ソルバー用。バックアップ作成時にメモリ上で記録を集計します。
    saveSteps(level, replay, seqNum = null) {
      this.#saveBest(this.data.steps, this.#getLevelKey(level, seqNum), level, replay);
    }

    saveShape(level, targetShape, replay, seqNum = null) {
      const key = this.#getLevelKey(level, seqNum);
      this.data.shapes[key] ??= {};
      return this.#saveBest(this.data.shapes[key], level.toSourceShape(targetShape), level, replay);
    }

    // 形状と手順は元の盤面の向きで保存し、形状一覧では表示中の向きに戻します。
    getShapesObj(level, seqNum = null) {
      const key = this.#getLevelKey(level, seqNum);
      return this.data.shapes[key];
    }

    getShapeRecords(level, seqNum = null) {
      return Object.entries(this.getShapesObj(level, seqNum) ?? {}).map(([shapeStr, record]) => ({
        shapeStr: level.fromSourceShape(shapeStr),
        steps: getRecordSteps(record),
        replay: typeof record === 'string' ? level.fromSourceReplay(record) : undefined,
      }));
    }

    getHighestScore(level, seqNum = null) {
      const key = this.#getLevelKey(level, seqNum);
      return getBestSteps(this.data.steps[key], this.data.shapes[key]);
    }

    getHighestScoreForSeqMode(num, mode) {
      const key = this.#getSeqModeKey(num, mode);
      return getBestSteps(undefined, this.data.shapes[key]);
    }

    getUnsolvedMinNum(checkMode) {
      let num = 1n;
      const mode = app.Level.getCheckModeStr(checkMode);
      while (this.data.shapes[this.#getSeqModeKey(num, mode)] !== undefined) {
        num++;
      }
      return num;
    }

    #getLevelKey(level, seqNum) {
      if (seqNum === null) return level.getRecordKey();
      return this.#getSeqModeKey(seqNum, app.Level.getCheckModeStr(level.getCheckMode()));
    }

    #getSeqModeKey(num, mode) {
      return `mode=${mode}&num=${num}`;
    }
  }

  if (isBrowser) {
    window.app = window.app || {};
    const savedata = new Savedata();
    savedata.ready = savedata.init();
    window.app.savedata = savedata;
  } else {
    module.exports = Savedata;
  }
})();
