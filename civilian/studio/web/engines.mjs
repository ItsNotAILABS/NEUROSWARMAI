// Deterministic, offline educational fixtures. No aircraft command interface.
export const VERSION = "0.3.0";
export const BENCH_SCENARIOS = ["complete", "missing", "duplicate", "malformed"];
export const MAX_ARTIFACT_BYTES = 32 * 1024 * 1024;

function int(value, min, max, name) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error("Invalid " + name);
  return value;
}
function seeded(seed) {
  let n = int(seed, 0, 4294967295, "seed") >>> 0;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}

// A fictional normalized instrument, NOT aircraft measurements or a physics model.
export function makeBenchFixture({seed = 42, count = 48, scenario = "complete"} = {}) {
  int(count, 12, 240, "sample count");
  if (!BENCH_SCENARIOS.includes(scenario)) throw new Error("Unknown fixture");
  const random = seeded(seed);
  const samples = Array.from({length: count}, (_, i) => ({
    sample: i,
    reading: Math.round((0.5 + 0.13 * Math.sin(i / 5) + 0.08 * (random() - 0.5)) * 1000) / 1000
  }));
  if (scenario === "missing") samples.splice(Math.floor(count / 3), 3);
  if (scenario === "duplicate") samples.splice(8, 0, {...samples[7]});
  if (scenario === "malformed") samples[4].reading = null;
  return {schema: "neuroswarm.synthetic.fixture.v1", provenance: "SYNTHETIC", seed,
    scenario, expected_samples: count, samples};
}

// Tests a document format and input validation, not vehicle condition.
export function inspectFixture(fixture) {
  const count = int(fixture.expected_samples, 12, 240, "sample count");
  if (!Array.isArray(fixture.samples) || fixture.samples.length > 480 ||
      fixture.provenance !== "SYNTHETIC") throw new Error("Invalid synthetic fixture");
  const seen = new Set(), duplicates = [], invalid = [], readings = [];
  for (let i = 0; i < fixture.samples.length; i++) {
    const row = fixture.samples[i];
    if (!row || !Number.isInteger(row.sample) || row.sample < 0 || row.sample >= count) {
      invalid.push(i); continue;
    }
    if (seen.has(row.sample)) duplicates.push(row.sample);
    seen.add(row.sample);
    if (typeof row.reading !== "number" || !Number.isFinite(row.reading) ||
        row.reading < 0 || row.reading > 1) invalid.push(i);
    else readings.push(row.reading);
  }
  const missing = Array.from({length: count}, (_, i) => i).filter(i => !seen.has(i));
  const mean = readings.length ? readings.reduce((a,b)=>a+b,0) / readings.length : null;
  return {expected: count, received: fixture.samples.length, unique: seen.size, missing, duplicates,
    invalid, mean: mean === null ? null : Math.round(mean * 1000) / 1000,
    status: missing.length || duplicates.length || invalid.length ? "DOCUMENT_ISSUES" : "FORMAT_COMPLETE",
    airworthiness_assessed: false};
}

// Virtual cellular automaton only: symbols in a finite, fixed-boundary grid.
// Cells do not represent aircraft, locations, routes, commands, or instruments.
export function makeWorld({width = 44, height = 26, seed = 42, density = .28} = {}) {
  int(width, 4, 100, "world width"); int(height, 4, 100, "world height");
  if (!Number.isFinite(density) || density < 0 || density > 1) throw new Error("Invalid density");
  const random = seeded(seed);
  return {width, height, seed, density, tick: 0, cells: Array.from({length:width*height},
    () => random() < density ? 1 : 0), births: 0, deaths: 0};
}
function validateWorld(world) {
  int(world.width,4,100,"world width"); int(world.height,4,100,"world height");
  int(world.tick,0,Number.MAX_SAFE_INTEGER-1,"tick");
  if (!Array.isArray(world.cells) || world.cells.length !== world.width*world.height ||
      world.cells.some(c=>c!==0&&c!==1)) throw new Error("Invalid cells");
}
export function worldMetrics(world) {
  validateWorld(world);
  const population = world.cells.reduce((a,b)=>a+b,0), fraction = population/world.cells.length;
  const entropy = fraction === 0 || fraction === 1 ? 0 :
    -fraction*Math.log2(fraction)-(1-fraction)*Math.log2(1-fraction);
  return {population, fraction, entropy, births: world.births, deaths: world.deaths,
    tick:world.tick};
}
export function stepWorld(world) {
  validateWorld(world);
  const {width:w,height:h,cells:old} = world;
  let births=0,deaths=0;
  const cells=old.map((alive,i)=>{
    const x=i%w,y=Math.floor(i/w); let neighbors=0;
    for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++){
      if(!dx&&!dy) continue;
      const nx=x+dx,ny=y+dy;
      if(nx>=0&&nx<w&&ny>=0&&ny<h) neighbors += old[ny*w+nx];
    }
    const next = neighbors===3 || (alive&&neighbors===2) ? 1 : 0;
    if(next&&!alive) births++;
    if(!next&&alive) deaths++;
    return next;
  });
  return {...world,tick:world.tick+1,cells,births,deaths};
}

export function toggleCell(world, x, y) {
  validateWorld(world);
  if(world.tick!==0) throw new Error("Edit initial state before stepping");
  int(x,0,world.width-1,"cell x");int(y,0,world.height-1,"cell y");
  const cells=world.cells.slice(), i=y*world.width+x;cells[i]=1-cells[i];
  return {...world,cells};
}

export async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) throw new Error("Secure local Web Crypto unavailable.");
  const digest=await globalThis.crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function makeEvidence({name, bytes, expected = "", now = new Date().toISOString()}){
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_ARTIFACT_BYTES)
    throw new Error("Artifact exceeds 32 MiB or invalid bytes");
  if (typeof name !== "string" || !name || name.length > 255 || /[\x00-\x1F\x7F]/.test(name))
    throw new Error("Invalid artifact name");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(now) || !Number.isFinite(Date.parse(now))) throw new Error("Invalid receipt timestamp");
  if (typeof expected !== "string") throw new Error("Invalid expected digest");
  expected=expected.trim().toLowerCase();
  if(expected && !/^[a-f0-9]{64}$/.test(expected)) throw new Error("Expected digest must have 64 hex characters");
  const digest=await sha256(bytes);
  return {schema:"neuroswarm.service-evidence.v1",source:"LOCAL_FILE",artifact_name:name,
    bytes:bytes.byteLength,sha256:digest,expected_sha256:expected||null,
    comparison:expected?(expected===digest?"MATCH":"MISMATCH"):"NOT_COMPARED",
    recorded_at:now,external_identity_verified:false,chain_anchored:false,chain_transaction:null};
}

export async function virtualReceipt(initial, current) {
  validateWorld(initial);validateWorld(current);
  return {schema:"neuroswarm.virtual-experiment.v1",provenance:"SYNTHETIC",
    rule:"B3/S23-fixed-boundary",width:initial.width,height:initial.height,
    seed:initial.seed,density:initial.density,ticks:current.tick,
    initial_cells:initial.cells,final_cells:current.cells,
    initial_sha256:await sha256(new Uint8Array(initial.cells)),
    final_sha256:await sha256(new Uint8Array(current.cells)),metrics:worldMetrics(current)};
}

// A receipt is checked by reconstructing the virtual world from its recorded
// initial symbols, not by trusting the reported final state or metrics.
export async function replayVirtualReceipt(receipt){
  if (!receipt || receipt.schema!=="neuroswarm.virtual-experiment.v1" ||
      receipt.provenance!=="SYNTHETIC" || receipt.rule!=="B3/S23-fixed-boundary")
    throw new Error("Unsupported virtual experiment receipt");
  if (receipt.width!==44 || receipt.height!==26) throw new Error("Unsupported Studio grid dimensions");
  int(receipt.ticks,0,2000,"experiment generations");
  const initial=makeWorld({width:receipt.width,height:receipt.height,seed:receipt.seed,
    density:receipt.density});
  initial.cells=Array.isArray(receipt.initial_cells)?receipt.initial_cells.slice():null;
  validateWorld(initial);
  if(!Array.isArray(receipt.final_cells)||receipt.final_cells.length!==initial.cells.length||
     receipt.final_cells.some(v=>v!==0&&v!==1)) throw new Error("Invalid final state");
  const initialDigest=await sha256(new Uint8Array(initial.cells));
  const finalDigest=await sha256(new Uint8Array(receipt.final_cells));
  if(initialDigest!==receipt.initial_sha256||finalDigest!==receipt.final_sha256)
    throw new Error("Experiment state checksum mismatch");
  let current=initial;
  const history=[worldMetrics(initial).population];
  for(let i=0;i<receipt.ticks;i++){
    current=stepWorld(current);history.push(worldMetrics(current).population);
  }
  if(current.cells.some((c,i)=>c!==receipt.final_cells[i])) throw new Error("Replay final state mismatch");
  const metrics=worldMetrics(current);
  if(!receipt.metrics||Object.keys(metrics).some(key=>receipt.metrics[key]!==metrics[key]))
    throw new Error("Replay metrics mismatch");
  return {initial,current,history};
}


// Descriptive statistics of the already-observed abstract cell populations.
export function historySummary(history){
  if(!Array.isArray(history)||history.length<1||history.length>2001||
    history.some(n=>!Number.isSafeInteger(n)||n<0||n>10000))throw new Error("Invalid history");
  let minimum=history[0],maximum=history[0],sum=0;
  for(const n of history){minimum=Math.min(minimum,n);maximum=Math.max(maximum,n);sum+=n}
  return {minimum,maximum,mean:sum/history.length,observations:history.length};
}
