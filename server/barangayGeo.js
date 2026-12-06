// Map locations (approximate centre points) of the barangays OpenUp serves, for
// the LGU / Super Admin heatmap pins. Geography only -- no statistics live here.
// Source: PhilAtlas barangay pages (https://www.philatlas.com/visayas/r07/cebu-city/...).
// "Budlaan" is listed there as Budla-an, "Buot" as Buot-Taup Pardo.
// A barangay that isn't listed simply gets no pin (lat/lng null).

const CEBU_CITY = {
  adlaon: [10.4366, 123.8681],
  agsungot: [10.4346, 123.9097],
  apas: [10.3374, 123.9044],
  babag: [10.3751, 123.8524],
  bacayan: [10.3862, 123.9212],
  banilad: [10.3476, 123.913],
  basakpardo: [10.2883, 123.8648],
  basaksannicolas: [10.2867, 123.8706],
  binaliw: [10.4249, 123.9149],
  bonbon: [10.3678, 123.8316],
  budlaan: [10.379, 123.8859],
  buhisan: [10.3151, 123.8485],
  bulacao: [10.2764, 123.8497],
  buot: [10.3479, 123.8079],
  buottauppardo: [10.3479, 123.8079],
  cogonpardo: [10.2746, 123.8599],
  guadalupe: [10.3232, 123.8838],
  inayawan: [10.2701, 123.8563],
};

const key = (name) => String(name || '').toLowerCase().replace(/[^a-z]/g, '');

function barangayLocation(name) {
  const p = CEBU_CITY[key(name)];
  return p ? { lat: p[0], lng: p[1] } : { lat: null, lng: null };
}

module.exports = { barangayLocation };
