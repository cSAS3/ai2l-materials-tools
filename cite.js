"use strict";
document.getElementById("copyRef").addEventListener("click", async () => {
  const text = document.getElementById("reference");
  const status = document.getElementById("copied");
  try {
    await navigator.clipboard.writeText(text.textContent);
    status.textContent = "引用文をコピーしました。";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(text);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = "引用文を選択しました。端末のコピー操作で保存してください。";
  }
});
