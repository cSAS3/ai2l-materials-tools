"use strict";
(() => {
  const api = window.AI2LRegression;
  const get = id => document.getElementById(id);
  const trainExample = api.sampleCSV;
  const testExample = "焼結温度 [°C],かさ密度 [g/cm³]\n1050,2.63\n1110,2.71\n1190,2.79\n1250,2.82\n";
  const tables = { train: null, test: null };
  const requests = { train: 0, test: 0 };
  const number = new Intl.NumberFormat("ja-JP", { maximumSignificantDigits: 5, useGrouping: false });
  let custom = false;

  function table(text, name) {
    const parsed = api.parseCSV(text);
    if (parsed.heads.some(h => !h) || new Set(parsed.heads).size !== parsed.heads.length) {
      throw Error("空の列名または重複した列名があります。各列に別の名前を付けてください。");
    }
    return { ...parsed, name };
  }
  function setColumns(reset = false) {
    const previousX = get("hx").value, previousY = get("hy").value;
    const shared = tables.train && tables.test ? tables.train.heads.filter(h => tables.test.heads.includes(h)) : [];
    for (const [id, candidate, fallback] of [["hx", previousX, 0], ["hy", previousY, 1]]) {
      const select = get(id);
      select.replaceChildren(...shared.map(h => new Option(h, h)));
      select.value = !reset && shared.includes(candidate) ? candidate : shared[fallback] || "";
    }
  }
  function row(container, cell, entries) {
    const tr = document.createElement("tr");
    entries.forEach(entry => {
      const item = document.createElement(cell);
      if (cell === "th") item.scope = "col";
      item.textContent = entry;
      tr.append(item);
    });
    container.append(tr);
  }
  function update() {
    get("results").hidden = true;
    get("confirmBox").hidden = true;
    get("errors").textContent = "";
    if (!tables.train || !tables.test) {
      get("errors").textContent = "学習用と検証用の両方の表を選んでください。";
      return;
    }
    try {
      const x = get("hx").value, y = get("hy").value;
      if (!x || !y || x === y) throw Error("両方の表に共通する異なる二つの列を選んでください。列名と単位を確認してください。");
      const measured = t => api.extract(t, t.heads.indexOf(x), t.heads.indexOf(y));
      const learn = measured(tables.train), check = measured(tables.test);
      if (!check.points.length) throw Error("検証用に有効な数値の組がありません。");
      const signature = p => p.x + "|" + p.y;
      if (learn.points.length === check.points.length &&
          learn.points.map(signature).sort().join(";") === check.points.map(signature).sort().join(";")) {
        get("confirmBox").hidden = false;
        if (!get("independent").checked) throw Error("二つの表のX・Yがすべて一致します。同じ試料を二重に使っていないか確認してください。");
      }
      const model = api.fit(learn.points);
      const avg = model.ymin + model.my * model.scaleY;
      const predictions = check.points.map(p => ({ p, pred: api.predict(model, p.x) }));
      let mae = 0, baseline = 0, outside = 0;
      const matched = new Set(learn.points.map(signature));
      let repeated = 0;
      const head = get("labels"), body = get("values");
      head.replaceChildren(); body.replaceChildren();
      row(head, "th", ["検証データ行", x, "実測 " + y, "予測中心", "95%予測区間", "Xの範囲"]);
      predictions.forEach(({ p, pred }, index) => {
        mae += Math.abs(p.y - pred.center) / predictions.length;
        baseline += Math.abs(p.y - avg) / predictions.length;
        if (pred.extrapolated) outside++;
        if (matched.has(signature(p))) repeated++;
        if (index < 100) row(body, "td", [p.record, number.format(p.x), number.format(p.y), number.format(pred.center),
          pred.observation95.map(v => number.format(v)).join(" ～ "), pred.extrapolated ? "範囲外" : "範囲内"]);
      });
      if (!Number.isFinite(mae) || !Number.isFinite(baseline)) throw Error("誤差が数値の表示範囲を超えました。単位を調整してください。");
      const unit = y.match(/[［\[]([^］\]]+)[］\]]\s*$/)?.[1] || "（Yの単位）";
      get("metrics").textContent = "別試料での平均絶対誤差　" + number.format(mae) + " " + unit;
      get("basis").textContent = "学習用の平均値で一律に予測した場合の誤差　" + number.format(baseline) + " " + unit +
        "。学習 " + model.n + " 件、検証 " + predictions.length + " 件。";
      get("range").textContent = "学習した " + x + " の範囲は " + number.format(model.xmin) + " ～ " + number.format(model.xmax) +
        "。検証試料のうち範囲外は " + outside + " 件です。" + (repeated ? " 学習用とX・Yが同じ行が " + repeated + " 件あります。試料IDで独立性を確かめてください。" : "");
      get("count").textContent = "行番号は見出しを除くデータ行です。無効な行（列数または数値）を学習用 " +
        (learn.missing + learn.badWidths) + " 件、検証用 " + (check.missing + check.badWidths) +
        " 件除外しました。表は先頭100件まで、誤差は全有効行で算出します。";
      get("results").hidden = false;
    } catch (error) { get("errors").textContent = error.message; }
  }
  function setLabels() {
    for (const kind of ["train", "test"]) get(kind + "Info").textContent = tables[kind]?.name || "未選択";
  }
  function example() {
    custom = false;
    for (const kind of ["train", "test"]) {
      requests[kind]++;
      get(kind + "File").value = "";
    }
    tables.train = table(trainExample, "架空の焼結データ・学習用");
    tables.test = table(testExample, "架空の別ロット・検証用");
    get("independent").checked = false;
    setLabels(); setColumns(true); update();
  }
  async function readFile(kind) {
    const f = get(kind + "File").files[0];
    if (!f) return;
    get("independent").checked = false;
    if (!custom) { tables.train = null; tables.test = null; custom = true; }
    const request = ++requests[kind];
    tables[kind] = null;
    setLabels(); setColumns(); update();
    try {
      if (f.size > 2097152) throw Error("ファイルは2 MiBまでです。");
      const bytes = await f.arrayBuffer();
      if (requests[kind] !== request) return;
      let input;
      try { input = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { input = new TextDecoder("shift_jis", { fatal: true }).decode(bytes); }
      tables[kind] = table(input, f.name);
      setLabels(); setColumns(); update();
    } catch (error) {
      if (requests[kind] === request) get("errors").textContent = f.name + "　" + error.message;
    }
  }
  for (const kind of ["train", "test"]) get(kind + "File").addEventListener("change", () => readFile(kind));
  for (const id of ["hx", "hy"]) get(id).addEventListener("change", () => {
    get("independent").checked = false;
    update();
  });
  get("independent").addEventListener("change", update);
  get("example").addEventListener("click", example);
  example();
})();
