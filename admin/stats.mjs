const TYPES = ['ASSIGNMENT', 'OPTIONAL', 'EVENT'];
const HR_BANDS = [
  ['0–9', 0, 10],
  ['10–19', 10, 20],
  ['20–29', 20, 30],
  ['30–39', 30, 40],
  ['40–49', 40, 50],
  ['50–99', 50, 100],
  ['100+', 100, Infinity],
];

const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export function buildCharts(items) {
  const quests = (items || []).map((item) => item?.data ?? {});

  const types = TYPES.map((type) => ({ label: type, count: quests.filter((quest) => quest.type === type).length }));

  const stars = Array.from({ length: 11 }, (_, value) => ({
    label: String(value),
    count: quests.filter((quest) => number(quest.stars) === value).length,
  }));

  const hr = HR_BANDS.map(([label, min, max]) => ({
    label,
    count: quests.filter((quest) => {
      const value = number(quest.hr);
      return value !== null && value >= min && value < max;
    }).length,
  }));

  return { types, stars, hr };
}