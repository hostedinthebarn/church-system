// One to four columns that stack on a phone (LGC-140).
const { leaf } = require('../content-page/lib/blocks.js');

const LAYOUTS = [
  {
    value: 'one',
    label: 'church:widgetColumnsOne',
    count: 1
  },
  {
    value: 'two',
    label: 'church:widgetColumnsTwo',
    count: 2
  },
  {
    value: 'third-left',
    label: 'church:widgetColumnsThirdLeft',
    count: 2
  },
  {
    value: 'third-right',
    label: 'church:widgetColumnsThirdRight',
    count: 2
  },
  {
    value: 'three',
    label: 'church:widgetColumnsThree',
    count: 3
  },
  {
    value: 'four',
    label: 'church:widgetColumnsFour',
    count: 4
  }
];
const showFor = min => ({
  $or: LAYOUTS.filter(l => l.count >= min).map(l => ({ layout: l.value }))
});
const column = (n, label) => ({
  type: 'area',
  label,
  if: showFor(n),
  options: { widgets: leaf() }
});

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetColumns',
    icon: 'church-columns-icon',
    description: 'church:widgetColumnsDescription'
  },
  icons: { 'church-columns-icon': 'ViewColumn' },
  fields: {
    add: {
      layout: {
        type: 'select',
        label: 'church:widgetColumnsLayout',
        def: 'two',
        choices: LAYOUTS.map(({ value, label }) => ({
          value,
          label
        }))
      },
      col1: column(1, 'church:widgetColumn1'),
      col2: column(2, 'church:widgetColumn2'),
      col3: column(3, 'church:widgetColumn3'),
      col4: column(4, 'church:widgetColumn4')
    }
  }
};
