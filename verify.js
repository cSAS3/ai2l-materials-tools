"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const format = value => new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 6 }).format(value);

  // Each face is specified in the order of its corners; the shared STL reader will parse these facets.
  function boxSTL(width, depth, height) {
    const corners = [[0,0,0],[width,0,0],[width,depth,0],[0,depth,0],
                     [0,0,height],[width,0,height],[width,depth,height],[0,depth,height]];
    const faces = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
    const lines = ["solid specimen"];
    for (const [a,b,c,d] of faces) {
      for (const tri of [[a,b,c],[a,c,d]]) {
        lines.push("facet normal 0 0 0","outer loop",...tri.map(i => "vertex " + corners[i].join(" ")), "endloop","endfacet");
      }
    }
    lines.push("endsolid specimen");
    return new TextEncoder().encode(lines.join("\n")).buffer;
  }

  function showResults(target, rows, tolerance, guess, value, unit) {
    const table = document.createElement("table");
    const headings = table.createTHead().insertRow();
    for (const text of ["項目","基準値","ツールの計算値"]) {
      const cell = document.createElement("th"); cell.scope = "col"; cell.textContent = text; headings.append(cell);
    }
    const body = table.createTBody();
    for (const [label,reference,actual] of rows) {
      const row = body.insertRow();
      const head = document.createElement("th"); head.scope = "row"; head.textContent = label; row.append(head);
      row.insertCell().textContent = format(reference); row.insertCell().textContent = format(actual);
    }
    const passed = rows.filter(([,expected,actual]) => Math.abs(expected-actual) <= tolerance(expected)).length;
    const verdict = document.createElement("strong");
    verdict.textContent = passed + " / " + rows.length + " 項目が許容差内で一致";
    target.replaceChildren(verdict,table);
    if (guess !== "") {
      const p = document.createElement("p");
      p.textContent = "あなたの予想 " + format(Number(guess)) + " " + unit + "。計算値との差（絶対値）は " + format(Math.abs(value-Number(guess))) + " " + unit + "。";
      target.append(p);
    }
  }

  function runBox() {
    const width=byId("width").valueAsNumber, depth=byId("depth").valueAsNumber, height=byId("height").valueAsNumber;
    const result=STLTool.measure(STLTool.parseSTL(boxSTL(width,depth,height)));
    const rows = [["幅（mm）",width,result.size[0]], ["奥行き（mm）",depth,result.size[1]], ["高さ（mm）",height,result.size[2]],
                  ["表面積（mm²）",2*(width*depth+depth*height+height*width),result.area]];
    showResults(byId("boxOut"),rows,ref => 1e-8 + Math.abs(ref) * 1e-12,byId("areaGuess").value,result.area,"mm²");
  }

  function runRegression() {
    const shift = byId("shift").valueAsNumber;
    const values = [1,3,6,6,10,11,12,16];
    const csv = "厚さ,測定値\n" + values.map((y,x) => x + "," + (y+shift)).join("\n");
    const calc = window.AI2LRegression;
    const points = calc.extract(calc.parseCSV(csv),0,1).points;
    const model = calc.fit(points), prediction = calc.predict(model,3.5);
    const rows = [
      ["傾き（MPa/mm）",2.011905,model.slope],
      ["予測の中心（MPa）",8.125+shift,prediction.center],
      ["平均の95%信用区間・下限（MPa）",7.345673+shift,prediction.mean95[0]],
      ["平均の95%信用区間・上限（MPa）",8.904327+shift,prediction.mean95[1]],
      ["次の測定の95%予測区間・下限（MPa）",5.787019+shift,prediction.observation95[0]],
      ["次の測定の95%予測区間・上限（MPa）",10.462981+shift,prediction.observation95[1]]
    ];
    showResults(byId("regOut"),rows,() => 1e-5,byId("predGuess").value,prediction.center,"MPa");
  }
  function wire(formId, outId, calculate) {
    const form = byId(formId), out = byId(outId);
    form.addEventListener("input", () => { out.textContent = "入力が変わりました。ボタンで照合してください。"; });
    form.addEventListener("submit", event => { event.preventDefault(); try { calculate(); } catch(error) { out.textContent = "計算を確認できませんでした。" + error.message; } });
    out.textContent = "予想ができたら、上のボタンで結果を表示できます。";
  }
  wire("boxForm","boxOut",runBox); wire("regForm","regOut",runRegression);
})();
