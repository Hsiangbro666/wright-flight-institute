
const $ = (id) => document.getElementById(id);

let student = null;
let answers = {
  design: "",
  reflection: "",
  quizCorrect: false
};

function show(id) {
  $(id).classList.remove("hidden");
}

function saveLocal() {
  if (!student) return;

  const key = "wrightFlightRecords";
  const records = JSON.parse(localStorage.getItem(key) || "{}");

  records[student.name + "_" + student.className] = {
    name: student.name,
    className: student.className,
    design: answers.design,
    reflection: answers.reflection,
    quizCorrect: answers.quizCorrect,
    updatedAt: new Date().toLocaleString("zh-TW")
  };

  localStorage.setItem(key, JSON.stringify(records));
  renderRecords();
}

function renderRecords() {
  const content = $("recordContent");

  content.innerHTML = "";

  const items = [
    ["紙飛機設計", answers.design],
    ["觀察與推論測驗", answers.quizCorrect ? "答對了！" : "尚未完成"],
    ["科學家心得", answers.reflection]
  ];

  items.forEach(([title, value]) => {
    const div = document.createElement("div");
    div.className = "record-item";

    const strong = document.createElement("strong");
    strong.textContent = title;

    const p = document.createElement("p");
    p.textContent = value || "尚未填寫";

    div.append(strong, p);
    content.appendChild(div);
  });

  show("recordPanel");
}

$("startBtn").addEventListener("click", () => {
  $("studentPanel").scrollIntoView({ behavior: "smooth" });
});

$("enterBtn").addEventListener("click", () => {
  const name = $("studentName").value.trim();
  const className = $("studentClass").value.trim();

  if (!name) {
    alert("請先輸入研究員姓名！");
    return;
  }

  student = { name, className };

  const key = "wrightFlightRecords";
  const records = JSON.parse(localStorage.getItem(key) || "{}");
  const saved = records[name + "_" + className];

  if (saved) {
    answers = {
      design: saved.design || "",
      reflection: saved.reflection || "",
      quizCorrect: saved.quizCorrect || false
    };

    $("design").value = answers.design;
    $("reflection").value = answers.reflection;
  }

  $("welcome").textContent = "歡迎回來，研究員 " + name + "！";
  show("missionPanel");
  renderRecords();

  $("missionPanel").scrollIntoView({ behavior: "smooth" });
});

$("saveDesign").addEventListener("click", () => {
  if (!student) return;

  answers.design = $("design").value.trim();
  saveLocal();
  alert("紙飛機設計想法已儲存！");
});

$("saveReflection").addEventListener("click", () => {
  if (!student) return;

  answers.reflection = $("reflection").value.trim();
  saveLocal();
  alert("研究心得已儲存！");
});

document.querySelectorAll(".choice").forEach((button) => {
  button.addEventListener("click", () => {
    const correct = button.dataset.answer === "correct";

    answers.quizCorrect = correct;

    $("quizFeedback").textContent = correct
      ? "答對了！觀察是直接看到或測量到的現象。"
      : "再想想看！觀察應該是實際看到的現象，而不是原因猜測。";

    if (student) saveLocal();
  });
});
