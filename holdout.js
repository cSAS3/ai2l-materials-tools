"use strict";
(() => {
  const api = window.AI2LRegression;
  const op = window.OperationRecord;
  const get = id => document.getElementById(id);
  const roles = ["train", "test"];
  const tables = { train: null, test: null };
  const requests = { train: 0, test: 0 };
  const errors = { train: "", test: "" };
  const trainingCheck = "Pressure [MPa],Strength [MPa]\n10,31\n20,49\n30,70\n40,89\n50,111\n";
  const testCheck = "Pressure [MPa],Strength [MPa]\n20,54\n35,76\n60,111\n";
  const testExample = "焼結温度 [°C],かさ密度 [g/cm³]\n1050,2.63\n1110,2.71\n1190,2.79\n1250,2.82\n";
  const pageSize = 100;
  const fmt = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6, useGrouping:false });
  const display = value => Number.isFinite(value) ? fmt.format(value) : "—";
  const en = () => get("operation-record").lang === "en";
  const local = (ja, english) => en() ? english : ja;
  let custom = false, record = null, pageIndex = 0, failure = "";
  const preferredColumns = Object.create(null);

  function table(text, name, meta) {
    const parsed = api.parseCSV(text);
    if (parsed.heads.some(h => !h) || new Set(parsed.heads).size !== parsed.heads.length) {
      throw Error("空の列名または重複した列名があります。Unique, nonempty headers are required.");
    }
    return { ...parsed, name, meta: { name, ...meta, headers: parsed.heads, dataRows: parsed.rows.length } };
  }

  function setColumns(reset = false) {
    const shared = tables.train && tables.test ? tables.train.heads.filter(h => tables.test.heads.includes(h)) : [];
    const numeric = shared.filter(h => {
      const i = tables.train.heads.indexOf(h);
      return tables.train.rows.some(r => r.length === tables.train.heads.length && Number.isFinite(api.readNumber(r[i])));
    });
    for (const [id, fallback] of [["hx", numeric[0]], ["hy", numeric[1]], ["sampleID", ""], ["lotID", ""]]) {
      const select = get(id);
      if (reset) delete preferredColumns[id];
      const previous = preferredColumns[id];
      const opts = shared.map(h => new Option(h, h));
      if (id === "sampleID" || id === "lotID") opts.unshift(new Option("—", ""));
      select.replaceChildren(...opts);
      select.value = shared.includes(previous) ? previous : fallback || "";
    }
  }

  // Data-record numbers count parsed records (not physical lines within a quoted field).
  function selectedRows(source, xName, yName, sampleName, lotName) {
    const [xi, yi, si, li] = [xName, yName, sampleName, lotName].map(name => source.heads.indexOf(name));
    return source.rows.map((cells, index) => {
      const widthOK = cells.length === source.heads.length;
      const rawX = widthOK ? cells[xi] : null, rawY = widthOK ? cells[yi] : null;
      const x = api.readNumber(rawX), y = api.readNumber(rawY);
      const badX = !Number.isFinite(x), badY = !Number.isFinite(y);
      let exclusion = null;
      if (!widthOK) exclusion = "wrong_column_count";
      else if (badX && badY) exclusion = "invalid_x_and_y";
      else if (badX) exclusion = "invalid_x";
      else if (badY) exclusion = "invalid_y";
      return { row:index + 1, sampleID:widthOK && si >= 0 ? cells[si] || null : null,
        lotID:widthOK && li >= 0 ? cells[li] || null : null, rawX, rawY,
        x:badX ? null : x, y:badY ? null : y, columnCount:cells.length, exclusion };
    });
  }
  function compareIDs(a, b, key, enabled) {
    if (!enabled) return null;
    function count(rows) {
      const ids = new Set(), repeated = new Set();
      let missing = 0;
      for (const row of rows) {
        const id = row[key];
        if (id === null) { missing++; continue; }
        if (ids.has(id)) repeated.add(id);
        ids.add(id);
      }
      return { ids, missing, repeated:[...repeated] };
    }
    const left = count(a), right = count(b);
    return { shared:[...left.ids].filter(id => right.ids.has(id)), missingTrain:left.missing,
      missingTest:right.missing, repeatedTrain:left.repeated, repeatedTest:right.repeated };
  }
  const exclusionNames = {
    wrong_column_count:["列数が見出しと不一致", "Column count differs from header"],
    invalid_x_and_y:["XとYが欠測・非数値", "Missing or nonnumeric X and Y"],
    invalid_x:["Xが欠測・非数値", "Missing or nonnumeric X"],
    invalid_y:["Yが欠測・非数値", "Missing or nonnumeric Y"]
  };
  function reason(key) { return local(...exclusionNames[key]); }
  function unit(header) { return header.match(/[［\[（(]([^］\]）)]+)[］\]）)]\s*$/u)?.[1] || null; }

  function evaluate(train, test, x, y, sampleID, lotID, acceptMatchingPairs) {
    if (!x || !y || new Set([x, y, sampleID, lotID].filter(Boolean)).size !== 2 + Number(Boolean(sampleID)) + Number(Boolean(lotID))) {
      throw Error("X、Y、指定したIDには別々の共通列を選んでください。Select distinct shared columns for X, Y and each ID.");
    }
    const learn = selectedRows(train, x, y, sampleID, lotID), check = selectedRows(test, x, y, sampleID, lotID);
    const a = learn.filter(r => !r.exclusion), b = check.filter(r => !r.exclusion);
    if (!b.length) throw Error("検証表に有効なX・Yがありません。No valid numeric X/Y pairs in the test table.");
    const sampleAudit = compareIDs(a, b, "sampleID", sampleID);
    const lotAudit = compareIDs(a, b, "lotID", lotID);
    const signature = r => JSON.stringify([r.x, r.y]);
    const pairs = new Set(a.map(signature));
    const repeated = b.filter(r => pairs.has(signature(r))).length;
    const samePairs = a.length === b.length && repeated === b.length &&
      JSON.stringify(a.map(signature).sort()) === JSON.stringify(b.map(signature).sort());
    if (train.meta.sha256 && train.meta.sha256 === test.meta.sha256) {
      const diagnostic = Error("二つのファイルの元バイトが同一です。別試料を独立に測定した表を選んでください。Identical file contents; supply a separate test table.");
      diagnostic.code = "same_file"; throw diagnostic;
    }
    if (sampleAudit?.shared.length || lotAudit?.shared.length) {
      throw Error("両群に共通する試料ID／ロットIDがあるため保留しました。Shared specimen or lot IDs: " +
        [...(sampleAudit?.shared || []), ...(lotAudit?.shared || [])].slice(0,6).join(", "));
    }
    if (samePairs && !acceptMatchingPairs) {
      const diagnostic = Error("両表の有効なX・Yがすべて一致します。試料記録を照合してください。Identical X/Y pairs; check specimen records.");
      diagnostic.code = "matching_pairs"; throw diagnostic;
    }
    const model = api.fit(a);
    const xMean = model.xmin + model.mx * model.scaleX, yMean = model.ymin + model.my * model.scaleY;
    const intercept = yMean - model.slope * xMean;
    // The centred prediction is evaluated by predict(). Its intercept at x=0 may be unrepresentable.
    const optionalIntercept = Number.isFinite(intercept) ? intercept : null;
    let mae = 0, baseline = 0, outside = 0;
    const predictions = check.map(r => {
      if (r.exclusion) return { ...r, status:"excluded", center:null, residual:null, absoluteError:null,
        baselineCenter:null, baselineAbsoluteError:null, observation95:null, extrapolated:null };
      const pred = api.predict(model, r.x), residual = r.y - pred.center;
      const absoluteError = Math.abs(residual), baselineAbsoluteError = Math.abs(r.y - yMean);
      mae += absoluteError / b.length;
      baseline += baselineAbsoluteError / b.length;
      if (pred.extrapolated) outside++;
      return { ...r, status:"evaluated", center:pred.center, residual, absoluteError,
        baselineCenter:yMean, baselineAbsoluteError, observation95:pred.observation95, extrapolated:pred.extrapolated };
    });
    if (![mae, baseline].every(Number.isFinite)) throw Error("誤差の計算範囲を超えました。Rescale the measurements.");
    const first = predictions.find(r => r.status === "evaluated");
    return { tool:"Holdout", schema:"ai2l.materials.holdout.audit.v1", trainingFile:train.name, testFile:test.name,
      inputs:{training:train.meta,test:test.meta}, xColumn:x, yColumn:y, sampleIDColumn:sampleID || null, lotIDColumn:lotID || null,
      units:{x:unit(x),y:unit(y)}, trainingRows:a.length, testRows:b.length, maeDenominator:b.length,
      trainingXRange:[model.xmin,model.xmax], trainingXMean:xMean, trainingYMean:yMean, slope:model.slope, intercept:optionalIntercept,
      slope95:model.slopeInterval, degreesOfFreedom:model.df, t975:model.t, regressionMAE:mae, trainingMeanMAE:baseline,
      extrapolatedTestRows:outside, matchingTestRows:repeated, identicalPairOverride:samePairs && acceptMatchingPairs,
      idAudit:{scope:"Valid rows in the selected X/Y columns; ID comparison is exact after trimming.",specimen:sampleAudit,lot:lotAudit},
      independence:custom ? "Verify independent specimens and lots against original records." : "Synthetic teaching example.",
      method:"Training-only least-squares line. Centered prediction: meanY+slope*(x-meanX). All valid test rows, including extrapolations, equally weighted. MAE = mean(abs(observed-predicted)); baseline = training mean Y. Prediction interval for one observation: independent normal errors, constant variance, reference prior p(alpha,beta,sigma²) proportional to 1/sigma².",
      rowNumbering:"1-based parsed data records; header and empty lines are omitted. Excluded records retain their number.",
      trainingData:learn, testData:predictions,
      firstTestPrediction:{row:first.row, x:first.x, observed:first.y, center:first.center, observation95:first.observation95, extrapolated:first.extrapolated} };
  }

  function addRow(container, tag, values) {
    const tr = document.createElement("tr");
    for (const value of values) {
      const td = document.createElement(tag);
      if (tag === "th") td.scope = "col";
      td.textContent = value; tr.append(td);
    }
    container.append(tr);
  }
  function renderTable(r) {
    const head = get("labels"), body = get("values");
    head.replaceChildren(); body.replaceChildren();
    addRow(head, "th", [local("検証行","Test row"),local("試料ID／ロットID","Specimen / lot ID"),r.xColumn,r.yColumn,
      local("予測中心","Prediction"),local("実測−予測","Observed − predicted"),local("絶対誤差","Absolute error"),
      local("平均基準の絶対誤差","Baseline absolute error"),local("一測定95%区間","95% prediction interval"),local("判定","Status")]);
    const start = pageIndex * pageSize, end = Math.min(start + pageSize, r.testData.length);
    for (const v of r.testData.slice(start,end)) {
      addRow(body,"td",[v.row,[v.sampleID || "—",v.lotID || "—"].join(" / "),display(v.x),display(v.y),display(v.center),
        display(v.residual),display(v.absoluteError),display(v.baselineAbsoluteError),v.observation95?.map(display).join(" … ") || "—",
        v.exclusion ? reason(v.exclusion) : v.extrapolated ? local("範囲外","Extrapolated") : local("範囲内","In range")]);
    }
    get("count").textContent = local("表示する検証データ行","Test records shown") + " " + (start + 1) + "–" + end + " / " + r.testData.length +
      " · " + local("MAEの分母（有効行）","MAE denominator (valid rows)") + " " + r.maeDenominator;
    get("pager").hidden = r.testData.length <= pageSize;
    get("prevRows").disabled = !pageIndex; get("nextRows").disabled = end === r.testData.length;
  }
  function renderExcluded() {
    const host = get("excludedRows");
    host.replaceChildren();
    if (!record || !host.parentElement.open) return;
    for (const [group, data] of [[local("学習","Training"),record.trainingData],[local("検証","Test"),record.testData]]) {
      const excluded = data.filter(r => r.exclusion);
      const p = document.createElement("p");
      p.textContent = group + " (" + excluded.length + ") " + excluded.map(r => "#" + r.row + " " + reason(r.exclusion)).join(" / ");
      host.append(p);
    }
  }
  function render() {
    for (const kind of roles) get(kind + "Info").textContent = tables[kind]?.name || local("未選択","No file selected");
    get("errors").textContent = failure;
    get("results").hidden = !record;
    if (!record) {
      op.set([["状態","Status",["計算保留","Calculation withheld"]],
        ["理由","Reason",failure],["学習表 / 検証表","Training / test file",(tables.train?.name || "—") + " / " + (tables.test?.name || "—")]]);
      return;
    }
    const r = record, u = r.units.y || "[Y]", f = r.firstTestPrediction;
    get("metrics").textContent = local("検証行の平均絶対誤差","Test mean absolute error") + "  " + display(r.regressionMAE) + " " + u;
    get("basis").textContent = local("学習Y平均で予測した基準のMAE","MAE of the training-mean baseline") + "  " + display(r.trainingMeanMAE) + " " + u +
      " · " + local("学習 / 検証 有効行","Valid training / test rows") + "  " + r.trainingRows + " / " + r.testRows;
    get("range").textContent = local("学習X範囲","Training X range") + "  " + r.trainingXRange.map(display).join(" … ") + " · " +
      local("範囲外の検証行","Extrapolated test rows") + "  " + r.extrapolatedTestRows;
    const notes = [];
    for (const [label, result] of [[local("試料ID","Specimen ID"),r.idAudit.specimen],[local("ロットID","Lot ID"),r.idAudit.lot]]) {
      notes.push(label + " " + (!result ? local("未指定","not selected") :
        local("共通 / 学習欠測 / 検証欠測","shared / missing train / missing test") + " " +
        [result.shared.length,result.missingTrain,result.missingTest].join(" / ")));
      if (label === local("試料ID","Specimen ID") && result && (result.repeatedTrain.length || result.repeatedTest.length)) {
        notes.push(local("同一表内に反復した試料IDあり","Repeated specimen IDs within a table"));
      }
    }
    if (r.matchingTestRows) notes.push(local("両表でX・Yが一致する検証行","Test rows sharing a training X/Y pair") + " " + r.matchingTestRows);
    notes.push(custom ? local("採取・測定上の独立性は原記録で確認してください。","Check sampling independence in the original records.") :
      local("架空の教材データです。","Synthetic teaching data."));
    get("identityNote").textContent = notes.join(" · ");
    renderTable(r); renderExcluded();
    op.set([
      ["学習表 → 検証表","Training file → test file",r.trainingFile + " → " + r.testFile],
      ["X → Y（列名・単位）","Predictor → response (source headers)",r.xColumn + " → " + r.yColumn],
      ["使用行 学習 / 検証","Valid rows: training / test",r.trainingRows + " / " + r.testRows],
      ["除外行 学習 / 検証","Excluded rows: training / test",(r.trainingData.length-r.trainingRows) + " / " + (r.testData.length-r.testRows)],
      ["学習平均 X / Y","Training means X / Y",display(r.trainingXMean) + " / " + display(r.trainingYMean)],
      ["回帰の傾き / 切片","Slope / intercept",display(r.slope) + " / " + display(r.intercept)],
      ["MAE 回帰 / 平均基準","MAE: regression / mean baseline",display(r.regressionMAE) + " / " + display(r.trainingMeanMAE) + " " + u],
      ["MAEの分母 / 範囲外","MAE denominator / extrapolated",r.maeDenominator + " / " + r.extrapolatedTestRows],
      ["先頭の有効検証行","First valid test row","#" + f.row + ": X=" + display(f.x) + ", Y=" + display(f.observed) + ", ŷ=" + display(f.center) + ", 95% PI=[" + f.observation95.map(display).join(", ") + "]"],
      ["試料ID / ロットIDの列","Specimen / lot ID columns",(r.sampleIDColumn || "—") + " / " + (r.lotIDColumn || "—")],
      ["入力の一致確認","Verify your input files",custom ? ["JSON内のSHA-256と元ファイルを照合します。","Compare the SHA-256 hashes in the JSON record with the original files."] :
        ["組み込みの架空例。元の列と全評価値はJSONに含まれます。","Built-in synthetic input. Column names and all evaluated values are recorded in JSON."]]
    ], r);
  }
  function update() {
    record = null; pageIndex = 0; failure = "";
    get("confirmBox").hidden = true; get("independent").disabled = false;
    if (!tables.train || !tables.test) {
      failure = roles.map(k => errors[k]).filter(Boolean).join(" / ") ||
        "学習用と検証用の両方の表を選んでください。Choose both training and test files.";
    } else {
      try { record = evaluate(tables.train,tables.test,get("hx").value,get("hy").value,get("sampleID").value,get("lotID").value,get("independent").checked);
        get("confirmBox").hidden = !record.identicalPairOverride;
      } catch (e) {
        failure = e.message;
        get("confirmBox").hidden = e.code !== "matching_pairs" && e.code !== "same_file";
        get("independent").disabled = e.code === "same_file";
      }
    }
    render();
  }
  function example(check = false) {
    custom = false;
    for (const role of roles) { requests[role]++; errors[role] = ""; get(role + "File").value = ""; }
    const meta = {origin:"synthetic built-in",encoding:"UTF-8",sha256:null};
    tables.train = table(check ? trainingCheck : api.sampleCSV,check ? "check-train.csv" : "sintering.csv",meta);
    tables.test = table(check ? testCheck : testExample,check ? "check-test.csv" : "separate-lot.csv",meta);
    get("independent").checked = false;
    setColumns(true); update();
  }
  async function readFile(kind) {
    const file = get(kind + "File").files[0];
    if (!file) return;
    if (!custom) {
      for (const role of roles) { requests[role]++; tables[role] = null; errors[role] = ""; }
      custom = true;
    }
    const request = ++requests[kind];
    get("independent").checked = false;
    tables[kind] = null; errors[kind] = "";
    setColumns(); update();
    try {
      if (file.size > 2097152) throw Error("上限は2 MiBです。The file limit is 2 MiB.");
      const bytes = await file.arrayBuffer();
      let text, encoding = "utf-8";
      try { text = new TextDecoder(encoding, {fatal:true}).decode(bytes); }
      catch { encoding = "shift_jis"; text = new TextDecoder(encoding, {fatal:true}).decode(bytes); }
      const subtle = window.crypto?.subtle;
      if (!subtle) throw Error("ファイル照合にはHTTPSまたは端末内のHTMLを開いてください。Open the HTTPS or local file version to verify file identity.");
      const digest = await subtle.digest("SHA-256",bytes);
      const sha256 = [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2,"0")).join("");
      if (request !== requests[kind]) return;
      tables[kind] = table(text,file.name,{origin:"user-selected",encoding,bytes:file.size,sha256});
    } catch (e) {
      if (request !== requests[kind]) return;
      errors[kind] = file.name + " · " + e.message;
    }
    setColumns(); update();
  }
  for (const k of roles) get(k + "File").addEventListener("change",() => readFile(k));
  for (const id of ["hx","hy","sampleID","lotID"]) get(id).addEventListener("change",() => { preferredColumns[id] = get(id).value; get("independent").checked = false; update(); });
  get("example").addEventListener("click",() => example());
  get("auditExample").addEventListener("click",() => example(true));
  get("independent").addEventListener("change",update);
  get("prevRows").addEventListener("click",() => { pageIndex--; renderTable(record); });
  get("nextRows").addEventListener("click",() => { pageIndex++; renderTable(record); });
  get("excludedRows").parentElement.addEventListener("toggle",renderExcluded);
  new MutationObserver(render).observe(get("operation-record"),{attributes:true,attributeFilter:["lang"]});
  op.sources([api.parseCSV,api.readNumber,selectedRows,compareIDs,api.fit,api.predict,evaluate]);
  example();
})();
