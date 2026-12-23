// 页面上的少量交互：拖拽上传、技能快捷添加、删除确认、"至今"开关、拖到「私密」、快速记录展开收起、下拉菜单、筛选。

// 拖拽上传：.dropzone 内含一个 file input。
// 多次拖入或多次点选的文件会累加（方便从不同文件夹分批选），每个文件都可以单独移除。
document.querySelectorAll(".dropzone").forEach((zone) => {
  const input = zone.querySelector("input[type=file]");
  const text = zone.querySelector(".dz-text");
  const original = text.textContent;
  const list = document.createElement("ul");
  list.className = "file-list";
  zone.after(list);

  let picked = [];  // 当前已选的全部文件
  const keyOf = (f) => `${f.name}|${f.size}|${f.lastModified}`;

  // 把 picked 写回 input，表单提交时才会带上全部文件
  const syncInput = () => {
    const dt = new DataTransfer();
    picked.forEach((f) => dt.items.add(f));
    input.files = dt.files;
  };

  const render = () => {
    list.innerHTML = "";
    picked.forEach((f, i) => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="fl-name"></span><button type="button" class="link-btn danger" title="移除">✕</button>`;
      li.querySelector(".fl-name").textContent = f.name;
      li.querySelector("button").addEventListener("click", () => {
        picked.splice(i, 1);
        syncInput();
        render();
      });
      list.appendChild(li);
    });
    text.textContent = picked.length ? `已选择 ${picked.length} 个文件，可继续拖入或点击添加` : original;
    zone.classList.toggle("has-files", picked.length > 0);
  };

  const addFiles = (files) => {
    const seen = new Set(picked.map(keyOf));
    for (const f of files) {
      if (!seen.has(keyOf(f))) {
        picked.push(f);
        seen.add(keyOf(f));
      }
    }
    syncInput();
    render();
    if (picked.length && zone.hasAttribute("data-autosubmit")) {
      text.textContent = "正在上传…";
      zone.closest("form").submit();
    }
  };

  // 点选文件时浏览器会用新选择替换 input.files，所以先取出新文件再合并
  input.addEventListener("change", () => addFiles([...input.files]));
  ["dragenter", "dragover"].forEach((ev) =>
    zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add("dragging"); })
  );
  ["dragleave", "drop"].forEach((ev) =>
    zone.addEventListener(ev, () => zone.classList.remove("dragging"))
  );
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    addFiles([...e.dataTransfer.files]);
  });
});

// 点击已有技能，追加到技能输入框
document.querySelectorAll("[data-skill]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.querySelector("input[name=skills]");
    const current = input.value.split(/[,，、;；]/).map((s) => s.trim()).filter(Boolean);
    if (!current.includes(btn.dataset.skill)) current.push(btn.dataset.skill);
    input.value = current.join("、");
  });
});

// 危险操作前确认：表单上的 data-confirm，或者点的那个按钮上的 data-confirm（同一个表单里不同按钮问法不同）
document.querySelectorAll("form").forEach((form) => {
  form.addEventListener("submit", (e) => {
    const msg = e.submitter?.dataset.confirm || form.dataset.confirm;
    if (msg && !confirm(msg)) e.preventDefault();
  });
});

// "至今"勾选后禁用结束时间
const ongoing = document.querySelector("input[name=ongoing]");
if (ongoing) {
  const end = document.querySelector("input[name=end]");
  ongoing.addEventListener("change", () => { end.disabled = ongoing.checked; });
}

// 下拉框决定表单提交地址（详情页"从待归类选择文件"）
document.querySelectorAll("form[data-dynamic-action]").forEach((form) => {
  const select = form.querySelector("[data-action-select]");
  form.addEventListener("submit", (e) => {
    if (!select.value) { e.preventDefault(); return; }
    form.action = select.value;
  });
});

// 把文件卡片或经历卡片拖到导航栏的「私密」上，就设为私密（放进私密不需要确认，移出才需要）
const PRIVATE_DRAG = "application/x-imap-private";
const privateDrop = document.querySelector("[data-private-drop]");
if (privateDrop) {
  document.addEventListener("dragstart", (e) => {
    const tile = e.target.closest?.("[data-att-id], [data-entry-id]");
    if (!tile) return;
    const url = tile.dataset.attId ? `/files/${tile.dataset.attId}/visibility` : `/entries/${tile.dataset.entryId}/visibility`;
    e.dataTransfer.setData(PRIVATE_DRAG, url);
    document.body.classList.add("dragging-item");
  });
  document.addEventListener("dragend", () => document.body.classList.remove("dragging-item"));

  const accepts = (e) => e.dataTransfer.types.includes(PRIVATE_DRAG);
  ["dragenter", "dragover"].forEach((ev) => privateDrop.addEventListener(ev, (e) => {
    if (!accepts(e)) return;
    e.preventDefault();
    privateDrop.classList.add("drop-hover");
  }));
  privateDrop.addEventListener("dragleave", () => privateDrop.classList.remove("drop-hover"));
  privateDrop.addEventListener("drop", (e) => {
    if (!accepts(e)) return;
    e.preventDefault();
    const form = document.createElement("form");
    form.method = "post";
    form.action = e.dataTransfer.getData(PRIVATE_DRAG);
    const fields = { value: "private", next: location.pathname + location.search };
    for (const [name, value] of Object.entries(fields)) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
  });
}

// 个人主页的公开内容总览：全选、已选数量、批量设置。勾选里有私密经历时先问一下（第一道保险）
const batchForm = document.querySelector("form[data-batch-form]");
if (batchForm) {
  const boxes = [...batchForm.querySelectorAll("input[name=entry_id]")];
  const all = batchForm.querySelector("[data-check-all]");
  const count = batchForm.querySelector("[data-selected-count]");
  const refresh = () => {
    const n = boxes.filter((b) => b.checked).length;
    count.textContent = n ? `已选 ${n} 条` : "未选择";
    all.checked = n === boxes.length;
    all.indeterminate = n > 0 && n < boxes.length;
  };
  all.addEventListener("change", () => { boxes.forEach((b) => { b.checked = all.checked; }); refresh(); });
  boxes.forEach((b) => b.addEventListener("change", refresh));
  batchForm.addEventListener("submit", (e) => {
    const picked = boxes.filter((b) => b.checked);
    if (!picked.length) { e.preventDefault(); alert("先勾选经历"); return; }
    const value = e.submitter?.value;
    const privateCount = picked.filter((b) => b.hasAttribute("data-private")).length;
    let ok = "0";
    if (privateCount && value !== "private") {
      const action = value === "public" ? "公开" : "移出私密文件夹";
      // 点“确定”一起改；点“取消”只改其余的，私密的不动
      if (confirm(`勾选里有 ${privateCount} 条在私密文件夹里，确定也要${action}吗？\n（点“取消”则只改其余的）`)) ok = "1";
    }
    batchForm.querySelector("input[name=confirm]").value = ok;
  });
  refresh();
}

// 选好头像图片后马上预览
const avatarInput = document.querySelector("[data-avatar-input]");
if (avatarInput) {
  avatarInput.addEventListener("change", () => {
    const file = avatarInput.files[0];
    if (!file) return;
    const box = avatarInput.closest(".avatar-box");
    const img = document.createElement("img");
    img.className = "avatar";
    img.alt = "头像预览";
    img.src = URL.createObjectURL(file);
    box.querySelector(".avatar").replaceWith(img);
  });
}

// 首页的快速记录：点进去才展开；什么都没写时，点别处就收回一行
const quick = document.querySelector("[data-quick]");
if (quick) {
  const open = (on) => quick.classList.toggle("open", on);
  const isEmpty = () => !quick.elements.title.value.trim() && !quick.elements.note.value.trim() && !quick.elements.files.files.length;
  quick.addEventListener("focusin", () => open(true));
  document.addEventListener("pointerdown", (e) => { if (!quick.contains(e.target) && isEmpty()) open(false); });
  // 从电脑里拖文件进来时先展开，露出放文件的框
  document.addEventListener("dragenter", (e) => { if (e.dataTransfer?.types.includes("Files")) open(true); });
  if (!isEmpty()) open(true);  // 按“后退”回来时浏览器会恢复没保存的内容
}

// 下拉菜单（导航栏的「更多」、详情页的「⋯」）：点别处或按 Esc 收起
document.querySelectorAll("details[data-menu]").forEach((menu) => {
  document.addEventListener("pointerdown", (e) => { if (!menu.contains(e.target)) menu.open = false; });
  menu.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
});

// 首页筛选：下拉框、勾选框一改就生效；没填的不写进网址
const filters = document.querySelector("form[data-autosubmit-form]");
if (filters) {
  filters.addEventListener("change", (e) => { if (e.target.matches("select, input[type=checkbox]")) filters.requestSubmit(); });
  filters.addEventListener("submit", () => {
    const empty = [...filters.elements].filter((el) => el.name && !el.value);
    empty.forEach((el) => { el.disabled = true; });
    setTimeout(() => empty.forEach((el) => { el.disabled = false; }));  // 点“后退”回来时还能用
  });
}

// 详情页：换完星图特效回来时（网址带 #fx）保持展开，方便连着试
if (location.hash === "#fx") document.getElementById("fx")?.setAttribute("open", "");
