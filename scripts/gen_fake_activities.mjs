// Generates fake activities as a backup JSON for the app's "Restaurer" import.
// Usage: node scripts/gen_fake_activities.mjs [count=40] > fake-activities.json
import { readFileSync } from "node:fs";

const defaults = JSON.parse(readFileSync(new URL("../public/lib/defaults.json", import.meta.url)));
const N = Number(process.argv[2] || 40);
const pick = a => a[Math.floor(Math.random() * a.length)];
const int = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
const iso = d => d.toISOString().slice(0, 10);

const names = ["Colloque", "Gala", "Conférence", "Réunion", "Formation", "Lancement", "Souper-bénéfice", "Assemblée", "Atelier", "Spectacle"];
const topics = ["annuel", "de la rentrée", "des finissants", "printanier", "régional", "techno", "santé", "des partenaires"];
const firsts = ["Marie", "Luc", "Sophie", "Jean", "Isabelle", "Marc", "Julie", "François", "Nadia", "Éric"];
const lasts = ["Tremblay", "Gagnon", "Roy", "Côté", "Bouchard", "Gauthier", "Morin", "Lavoie", "Fortin", "Pelletier"];
const states = ["brouillon", "soumise", "approuvee", "planifiee", "facturee", "terminee"];

const activities = Array.from({ length: N }, (_, i) => {
  const start = new Date();
  start.setDate(start.getDate() + int(-120, 180));
  const days = int(0, 2);
  const end = new Date(start);
  end.setDate(end.getDate() + days);
  const client_type = Math.random() < 0.6 ? "interne" : "externe";
  const first = pick(firsts), last = pick(lasts);
  const reservations = Array.from({ length: int(1, 2) }, (_, r) => {
    const room = pick(defaults.rooms);
    const h = int(8, 18);
    return {
      id: `fake-res-${i}-${r}`,
      room_name: room.name,
      tariff_amount: client_type === "interne" ? room.price_internal : room.price_external,
      client_type,
      slots: Array.from({ length: days + 1 }, (_, d) => {
        const day = new Date(start);
        day.setDate(day.getDate() + d);
        return { date: iso(day), start_time: `${String(h).padStart(2, "0")}:00`, end_time: `${String(Math.min(h + int(2, 5), 23)).padStart(2, "0")}:00` };
      }),
      staff: [],
      services: [],
      other_fees: []
    };
  });
  const amount = int(100, 3000);
  const state = pick(states);
  return {
    id: `fake-${Date.now()}-${i}`,
    name: `${pick(names)} ${pick(topics)} ${start.getFullYear()}`,
    mode: "soumission",
    state,
    billed_at: state === "facturee" || state === "terminee" ? iso(end) : "",
    client_type,
    department: client_type === "externe" ? "CLIENT EXTERNE" : pick(defaults.departments),
    date_start: iso(start),
    date_end: iso(end),
    attendees_count: int(10, 400),
    description: "Données de test générées",
    responsable: `${first} ${last}`,
    responsable_first_name: first,
    responsable_last_name: last,
    activity_manager: {
      first_name: first,
      last_name: last,
      type: client_type === "interne" ? "employe" : "externe",
      email: `${first}.${last}@example.com`.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""),
      phone: `418-555-${String(int(0, 9999)).padStart(4, "0")}`
    },
    reservations,
    distributions: [{ id: `fake-dist-${i}`, account_code: pick(defaults.accounts).code, amount }]
  };
});

console.log(JSON.stringify({ activities }, null, 2));
