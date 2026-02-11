const API = "";

const state = {
  user: JSON.parse(localStorage.getItem("hs_user") || "null"),
  phoneLookup: localStorage.getItem("hs_phone") || "",
  selectedService: null,
  preferredPeriod: localStorage.getItem("hs_pref_period") || "tarde",
  selectedDate: new Date().toISOString().slice(0,10),
  selectedSlot: null,
  services: [],
};

const el = (html) => {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstChild;
};

function money(cents){
  return (cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
}

function toast(msg){
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.style.display = "block";
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(()=> t.style.display="none", 3200);
}

async function api(path, options){
  const res = await fetch(API + path, {
    headers: {"Content-Type":"application/json"},
    ...options
  });
  const data = await res.json().catch(()=> ({}));
  if(!res.ok) throw new Error(data.error || "Erro");
  return data;
}

async function loadServices(){
  const rows = await api("/api/services");
  state.services = rows;
}

function route(){
  const hash = location.hash || "#/";
  if(hash.startsWith("#/meus")) return renderMeus();
  if(hash.startsWith("#/admin")) return renderAdmin();
  if(hash.startsWith("#/agendar")) return renderAgendar();
  return renderHome();
}

// ---------- Screens ----------
function renderHome(){
  const app = document.getElementById("app");
  app.innerHTML = "";
  const node = el(`
    <section class="grid">
      <div class="card">
        <div class="h1">Agende em poucos toques</div>
        <p class="p">Escolha o serviço, veja horários livres em tempo real e confirme sem mandar mensagem.</p>
        <div class="row">
          <button class="btn" id="go">Agendar agora</button>
          <button class="btn secondary" id="meus">Meus agendamentos</button>
        </div>
        <div class="hr"></div>
        <div class="row">
          <div class="field">
            <label>Seu período preferido</label>
            <select id="pref">
              <option value="manha">Manhã</option>
              <option value="tarde">Tarde</option>
              <option value="noite">Noite</option>
            </select>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="itemTitle">Acesso rápido</div>
        <p class="p">Se você já usou antes, seu cadastro fica salvo neste dispositivo.</p>
        <div class="row">
          <button class="btn secondary" id="clear">Limpar meu cadastro</button>
        </div>
      </div>
    </section>
  `);
  app.appendChild(node);

  node.querySelector("#pref").value = state.preferredPeriod;
  node.querySelector("#pref").addEventListener("change", (e)=>{
    state.preferredPeriod = e.target.value;
    localStorage.setItem("hs_pref_period", state.preferredPeriod);
    toast("Preferência salva.");
  });

  node.querySelector("#go").onclick = ()=> location.hash = "#/agendar";
  node.querySelector("#meus").onclick = ()=> location.hash = "#/meus";
  node.querySelector("#clear").onclick = ()=>{
    localStorage.removeItem("hs_user");
    localStorage.removeItem("hs_phone");
    state.user = null;
    state.phoneLookup = "";
    toast("Dados locais removidos.");
  };
}

function renderAgendar(){
  const app = document.getElementById("app");
  app.innerHTML = "";

  const serviceOptions = state.services.map(s =>
    `<option value="${s.id}">${s.name} — ${money(s.price_cents)} • ${s.duration_min} min</option>`
  ).join("");

  const node = el(`
    <section class="grid">
      <div class="card">
        <div class="h1">Novo agendamento</div>
        <p class="p">1) Serviço → 2) Data → 3) Horário → Confirmar.</p>

        <div class="row">
          <div class="field">
            <label>Serviço</label>
            <select id="service">
              <option value="">Selecione…</option>
              ${serviceOptions}
            </select>
          </div>

          <div class="field">
            <label>Data</label>
            <input id="date" type="date" />
          </div>

          <div class="field">
            <label>Período preferido</label>
            <select id="pref">
              <option value="manha">Manhã</option>
              <option value="tarde">Tarde</option>
              <option value="noite">Noite</option>
            </select>
          </div>
        </div>

        <div class="hr"></div>
        <div id="slots"></div>
      </div>

      <div class="card">
        <div class="itemTitle">Seus dados</div>
        <p class="p">Cadastro rápido: nome e WhatsApp. E-mail é opcional.</p>

        <div class="row">
          <div class="field">
            <label>Nome completo</label>
            <input id="name" placeholder="Ex.: João Silva" />
          </div>
          <div class="field">
            <label>WhatsApp</label>
            <input id="phone" placeholder="Ex.: +55 11 99999-9999" />
          </div>
        </div>
        <div class="row">
          <div class="field">
            <label>E-mail (opcional)</label>
            <input id="email" placeholder="voce@exemplo.com" />
          </div>
        </div>

        <div class="hr"></div>
        <div id="confirmBox"></div>
      </div>
    </section>
  `);
  app.appendChild(node);

  const serviceSel = node.querySelector("#service");
  const dateInp = node.querySelector("#date");
  const prefSel = node.querySelector("#pref");
  const slotsDiv = node.querySelector("#slots");
  const confirmBox = node.querySelector("#confirmBox");

  dateInp.value = state.selectedDate;
  prefSel.value = state.preferredPeriod;

  if(state.user){
    node.querySelector("#name").value = state.user.full_name || "";
    node.querySelector("#phone").value = state.user.phone || "";
    node.querySelector("#email").value = state.user.email || "";
  }

  async function refreshSlots(){
    state.selectedSlot = null;
    confirmBox.innerHTML = "";

    const serviceId = serviceSel.value;
    const date = dateInp.value;
    const pref = prefSel.value;

    if(!serviceId || !date){
      slotsDiv.innerHTML = `<p class="p">Selecione serviço e data para ver horários.</p>`;
      return;
    }

    try{
      const data = await api(`/api/availability?date=${encodeURIComponent(date)}&service_id=${encodeURIComponent(serviceId)}&preferred_period=${encodeURIComponent(pref)}`);
      const slots = data.slots;

      if(slots.length === 0){
        slotsDiv.innerHTML = `<p class="p">Sem horários livres neste dia para este serviço.</p>`;
        return;
      }

      slotsDiv.innerHTML = `
        <div class="itemTitle">Horários disponíveis</div>
        <p class="p">O horário marcado como “Melhor horário” tenta ficar perto do seu período preferido e também ajuda a preencher a agenda.</p>
        <div class="list" id="slotList"></div>
      `;

      const list = slotsDiv.querySelector("#slotList");
      slots.forEach(s=>{
        const row = el(`
          <div class="item ${s.is_best ? "best" : ""}">
            <div>
              <div class="itemTitle">${s.start_hhmm}</div>
              <div class="itemMeta">Duração até ${s.end_hhmm}${s.is_best ? " • sugestão do sistema" : ""}</div>
            </div>
            <div class="row">
              ${s.is_best ? `<span class="chip">Melhor horário</span>` : ""}
              <button class="btn secondary">Escolher</button>
            </div>
          </div>
        `);
        row.querySelector("button").onclick = ()=>{
          state.selectedSlot = s;
          renderConfirm(data.service, date);
        };
        list.appendChild(row);
      });

    }catch(e){
      slotsDiv.innerHTML = `<p class="p">Erro ao carregar horários: ${e.message}</p>`;
    }
  }

  function renderConfirm(service, date){
    const start = state.selectedSlot?.start_hhmm;
    if(!start) return;

    confirmBox.innerHTML = `
      <div class="itemTitle">Confirmar agendamento</div>
      <p class="p">Revise os dados e confirme.</p>
      <div class="item">
        <div>
          <div class="itemTitle">${service.name}</div>
          <div class="itemMeta">${date} • ${start} • ${money(service.price_cents)} • ${service.duration_min} min</div>
        </div>
        <span class="chip">${money(service.price_cents)}</span>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="confirm">Confirmar</button>
        <button class="btn secondary" id="addcal">Adicionar ao meu calendário</button>
      </div>
      <div class="hr"></div>
      <p class="p" id="msg"></p>
    `;

    confirmBox.querySelector("#addcal").onclick = ()=>{
      const ics = buildICS({
        title:`Hair Stylos — ${service.name}`,
        date,
        start_hhmm:start,
        duration_min: service.duration_min,
        description:`Agendamento no Salão Hair Stylos. Serviço: ${service.name}. Valor: ${money(service.price_cents)}.`
      });
      downloadTextFile(`hair-stylos-${date}-${start}.ics`, ics);
      toast("Arquivo de calendário gerado (.ics).");
    };

    confirmBox.querySelector("#confirm").onclick = async ()=>{
      const full_name = node.querySelector("#name").value.trim();
      const phone = node.querySelector("#phone").value.trim();
      const email = node.querySelector("#email").value.trim();

      if(!full_name || !phone){
        toast("Informe nome e WhatsApp.");
        return;
      }

      try{
        const u = await api("/api/users/upsert", {
          method:"POST",
          body: JSON.stringify({ full_name, phone, email })
        });
        state.user = u.user;
        localStorage.setItem("hs_user", JSON.stringify(state.user));
        localStorage.setItem("hs_phone", phone);

        const bk = await api("/api/bookings", {
          method:"POST",
          body: JSON.stringify({
            user_id: state.user.id,
            service_id: Number(serviceSel.value),
            date,
            start_hhmm: start
          })
        });

        confirmBox.querySelector("#msg").textContent = bk.simulated_message || "Agendamento confirmado.";
        toast("Agendamento confirmado!");
        // refresh to remove slot
        refreshSlots();

      }catch(e){
        toast(e.message);
      }
    };
  }

  serviceSel.addEventListener("change", refreshSlots);
  dateInp.addEventListener("change", refreshSlots);
  prefSel.addEventListener("change", ()=>{
    state.preferredPeriod = prefSel.value;
    localStorage.setItem("hs_pref_period", state.preferredPeriod);
    refreshSlots();
  });

  refreshSlots();
}

async function renderMeus(){
  const app = document.getElementById("app");
  app.innerHTML = "";

  const node = el(`
    <section class="card">
      <div class="h1">Meus agendamentos</div>
      <p class="p">Digite seu WhatsApp para buscar seus horários.</p>
      <div class="row">
        <div class="field">
          <label>WhatsApp</label>
          <input id="phone" placeholder="+55 11 99999-9999" />
        </div>
        <div class="field" style="min-width:140px; flex:0">
          <label>&nbsp;</label>
          <button class="btn" id="load">Buscar</button>
        </div>
      </div>
      <div class="hr"></div>
      <div id="result"></div>
    </section>
  `);
  app.appendChild(node);

  const phoneInp = node.querySelector("#phone");
  phoneInp.value = state.phoneLookup || "";

  node.querySelector("#load").onclick = async ()=>{
    const phone = phoneInp.value.trim();
    if(!phone) return toast("Informe o WhatsApp.");

    try{
      const data = await api(`/api/my-bookings?phone=${encodeURIComponent(phone)}`);
      state.phoneLookup = phone;
      localStorage.setItem("hs_phone", phone);

      const result = node.querySelector("#result");
      const renderList = (title, list) => {
        if(list.length === 0) return `<p class="p">${title}: nenhum.</p>`;
        const items = list.map(b=>`
          <div class="item">
            <div>
              <div class="itemTitle">${b.service_name} — ${b.date} ${minToHHMM(b.start_min)}</div>
              <div class="itemMeta">${money(b.price_cents)} • ${b.duration_min} min</div>
            </div>
            <div class="row">
              <button class="btn secondary" data-cancel="${b.id}">Cancelar</button>
              <button class="btn secondary" data-rebook="${b.service_id}">Reagendar</button>
            </div>
          </div>
        `).join("");
        return `<div class="itemTitle">${title}</div><div class="list" style="margin-top:10px">${items}</div>`;
      };

      result.innerHTML = `
        ${renderList("Próximos", data.upcoming)}
        <div class="hr"></div>
        ${renderList("Histórico", data.history)}
      `;

      result.querySelectorAll("[data-cancel]").forEach(btn=>{
        btn.onclick = async ()=>{
          const id = btn.getAttribute("data-cancel");
          await api(`/api/bookings/${id}/cancel`, { method:"POST" });
          toast("Cancelado.");
          node.querySelector("#load").click();
        };
      });

      result.querySelectorAll("[data-rebook]").forEach(btn=>{
        btn.onclick = ()=>{
          const sid = Number(btn.getAttribute("data-rebook"));
          location.hash = "#/agendar";
          // best effort: preselect service after navigation
          setTimeout(()=>{
            const sel = document.querySelector("#service");
            if(sel) sel.value = String(sid);
            sel?.dispatchEvent(new Event("change"));
          }, 80);
        };
      });

    }catch(e){
      toast(e.message);
    }
  };
}

async function renderAdmin(){
  const app = document.getElementById("app");
  app.innerHTML = "";

  const today = new Date().toISOString().slice(0,10);

  const node = el(`
    <section class="grid">
      <div class="card">
        <div class="h1">Admin — Agenda</div>
        <p class="p">Visão do dia (MVP). Bloqueios ajudam a evitar agendamentos fora do que você quer atender.</p>

        <div class="row">
          <div class="field">
            <label>Data</label>
            <input id="date" type="date" />
          </div>
          <div class="field" style="min-width:140px; flex:0">
            <label>&nbsp;</label>
            <button class="btn" id="load">Carregar</button>
          </div>
        </div>

        <div class="hr"></div>
        <div id="day"></div>
      </div>

      <div class="card">
        <div class="h1">Admin — Serviços</div>
        <p class="p">Edite preço/duração e ative/desative.</p>
        <div id="services"></div>
      </div>
    </section>
  `);
  app.appendChild(node);

  node.querySelector("#date").value = today;

  async function loadDay(){
    const date = node.querySelector("#date").value;
    const data = await api(`/api/admin/day?date=${encodeURIComponent(date)}`);
    const day = node.querySelector("#day");

    const bh = data.business_hours;
    const bhText = bh ? `${minToHHMM(bh.open_min)}–${minToHHMM(bh.close_min)} (step ${bh.slot_step_min}m)` : "Sem jornada configurada";

    const bookingsHtml = (data.bookings.length === 0)
      ? `<p class="p">Nenhum agendamento confirmado.</p>`
      : `<div class="list">${data.bookings.map(b=>`
          <div class="item">
            <div>
              <div class="itemTitle">${minToHHMM(b.start_min)} • ${b.service_name}</div>
              <div class="itemMeta">${b.full_name} • ${b.phone} • ${money(b.price_cents)}</div>
            </div>
            <span class="chip">Confirmado</span>
          </div>
        `).join("")}</div>`;

    const blocksHtml = (data.blocks.length === 0)
      ? `<p class="p">Sem bloqueios.</p>`
      : `<div class="list">${data.blocks.map(b=>`
          <div class="item">
            <div>
              <div class="itemTitle">Bloqueio: ${minToHHMM(b.start_min)}–${minToHHMM(b.end_min)}</div>
              <div class="itemMeta">${b.reason || "Sem motivo"}</div>
            </div>
            <button class="btn secondary" data-delblock="${b.id}">Remover</button>
          </div>
        `).join("")}</div>`;

    day.innerHTML = `
      <div class="item">
        <div>
          <div class="itemTitle">Jornada</div>
          <div class="itemMeta">${bhText}</div>
        </div>
        <span class="chip">${data.date}</span>
      </div>
      <div class="hr"></div>
      <div class="itemTitle">Agendamentos</div>
      ${bookingsHtml}
      <div class="hr"></div>
      <div class="itemTitle">Bloquear intervalo</div>
      <div class="row">
        <div class="field">
          <label>Início</label>
          <input id="bStart" type="time" value="12:00" />
        </div>
        <div class="field">
          <label>Fim</label>
          <input id="bEnd" type="time" value="13:00" />
        </div>
        <div class="field">
          <label>Motivo (opcional)</label>
          <input id="bReason" placeholder="Almoço / manutenção / etc." />
        </div>
        <div class="field" style="min-width:160px; flex:0">
          <label>&nbsp;</label>
          <button class="btn" id="addBlock">Bloquear</button>
        </div>
      </div>
      <div class="hr"></div>
      <div class="itemTitle">Bloqueios</div>
      ${blocksHtml}
    `;

    day.querySelector("#addBlock").onclick = async ()=>{
      const start_hhmm = day.querySelector("#bStart").value;
      const end_hhmm = day.querySelector("#bEnd").value;
      const reason = day.querySelector("#bReason").value.trim();
      await api("/api/admin/blocks", {
        method:"POST",
        body: JSON.stringify({ date: data.date, start_hhmm, end_hhmm, reason })
      });
      toast("Intervalo bloqueado.");
      loadDay();
    };

    day.querySelectorAll("[data-delblock]").forEach(btn=>{
      btn.onclick = async ()=>{
        const id = btn.getAttribute("data-delblock");
        await api(`/api/admin/blocks/${id}`, { method:"DELETE" });
        toast("Bloqueio removido.");
        loadDay();
      };
    });
  }

  node.querySelector("#load").onclick = loadDay;
  loadDay();

  // Services admin
  const svcBox = node.querySelector("#services");
  const services = await api("/api/admin/services");
  svcBox.innerHTML = `<div class="list">${
    services.map(s=>`
      <div class="item">
        <div style="flex:1">
          <div class="itemTitle">${s.name}</div>
          <div class="itemMeta">ID ${s.id}</div>
          <div class="row" style="margin-top:10px">
            <div class="field">
              <label>Preço (R$)</label>
              <input data-price="${s.id}" value="${(s.price_cents/100).toFixed(2)}" />
            </div>
            <div class="field">
              <label>Duração (min)</label>
              <input data-dur="${s.id}" value="${s.duration_min}" />
            </div>
            <div class="field">
              <label>Ativo</label>
              <select data-active="${s.id}">
                <option value="1" ${s.active===1?"selected":""}>Sim</option>
                <option value="0" ${s.active===0?"selected":""}>Não</option>
              </select>
            </div>
          </div>
        </div>
        <button class="btn secondary" data-save="${s.id}">Salvar</button>
      </div>
    `).join("")
  }</div>`;

  svcBox.querySelectorAll("[data-save]").forEach(btn=>{
    btn.onclick = async ()=>{
      const id = Number(btn.getAttribute("data-save"));
      const price = Number(svcBox.querySelector(`[data-price="${id}"]`).value.replace(",", "."));
      const dur = Number(svcBox.querySelector(`[data-dur="${id}"]`).value);
      const active = svcBox.querySelector(`[data-active="${id}"]`).value === "1";
      const svc = services.find(x=>x.id===id);
      await api(`/api/admin/services/${id}`, {
        method:"PUT",
        body: JSON.stringify({
          name: svc.name,
          price_cents: Math.round(price * 100),
          duration_min: dur,
          active
        })
      });
      toast("Serviço atualizado.");
      await loadServices();
    };
  });
}

// ---------- Utils ----------
function minToHHMM(min){
  const h = Math.floor(min/60);
  const m = min%60;
  return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0");
}

function buildICS({title, date, start_hhmm, duration_min, description}){
  // Simple local-time ICS
  const [y,mo,d] = date.split("-").map(Number);
  const [hh,mm] = start_hhmm.split(":").map(Number);
  const start = new Date(y, mo-1, d, hh, mm, 0);
  const end = new Date(start.getTime() + duration_min*60000);

  const fmt = (dt)=>{
    const yyyy = dt.getFullYear();
    const MM = String(dt.getMonth()+1).padStart(2,"0");
    const DD = String(dt.getDate()).padStart(2,"0");
    const HH = String(dt.getHours()).padStart(2,"0");
    const mm = String(dt.getMinutes()).padStart(2,"0");
    const ss = "00";
    return `${yyyy}${MM}${DD}T${HH}${mm}${ss}`;
  };

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Hair Stylos//Agendamento//PT-BR",
    "BEGIN:VEVENT",
    `UID:${Date.now()}@hairstylos`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${escapeICS(title)}`,
    `DESCRIPTION:${escapeICS(description || "")}`,
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n");
}

function escapeICS(s){
  return String(s).replace(/\\/g,"\\\\").replace(/\n/g,"\\n").replace(/,/g,"\\,").replace(/;/g,"\\;");
}

function downloadTextFile(filename, content){
  const blob = new Blob([content], {type:"text/calendar;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------- Boot ----------
window.addEventListener("hashchange", route);

(async function init(){
  await loadServices();
  route();
})();
