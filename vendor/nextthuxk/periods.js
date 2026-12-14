const PV_BEGIN = ['', '08:00', '08:50', '09:50', '10:40', '11:30', '13:30', '14:20', '15:20', '16:10', '17:05', '17:55', '19:20', '20:10', '21:00'];
const PV_END = ['', '08:45', '09:35', '10:35', '11:25', '12:15', '14:15', '15:05', '16:05', '16:55', '17:50', '18:40', '20:05', '20:55', '21:45'];
NX.pvToMin = hm => { const p = String(hm).split(':'); return Number(p[0]) * 60 + Number(p[1] || 0); };
NX.SLOT_RANGE = [
  [NX.pvToMin(PV_BEGIN[1]), NX.pvToMin(PV_END[2])],
  [NX.pvToMin(PV_BEGIN[3]), NX.pvToMin(PV_END[5])],
  [NX.pvToMin(PV_BEGIN[6]), NX.pvToMin(PV_END[7])],
  [NX.pvToMin(PV_BEGIN[8]), NX.pvToMin(PV_END[9])],
  [NX.pvToMin(PV_BEGIN[10]), NX.pvToMin(PV_END[11])],
  [NX.pvToMin(PV_BEGIN[12]), NX.pvToMin(PV_END[14])],
];
