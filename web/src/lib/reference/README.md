# Growth charts

You can compare one or more children on the same chart. **By age** compares readings at the same age. **By date** shows when you took each reading. **Since first entry** shows how much each child has grown since their first reading.

Switch to **Percentiles** to see how readings compare with the reference for the same age and sex. The 50th percentile is the midpoint. You can also see estimates beside eligible readings in the latest measurements and history. The reference covers height through age 19 and weight through age 10. [Mobile example](../../../../docs/images/mobile-percentiles.png)

## Sources

`who-growth.json` contains the World Health Organization’s published L, M, and S coefficients for the boys’ and girls’ charts. Each row contains the power, median, and spread in that order. Daily rows start at day zero. Monthly rows start at month 61. The app uses the coefficients to estimate percentiles for the age on the measurement date.

- Daily coefficients come from the expanded z-score spreadsheets in the [2006 WHO length and height standards](https://www.who.int/tools/child-growth-standards/standards/length-height-for-age) and the [2006 WHO weight standards](https://www.who.int/tools/child-growth-standards/standards/weight-for-age).
- Monthly coefficients come from the expanded z-score spreadsheets in the [2007 WHO height reference](https://www.who.int/tools/growth-reference-data-for-5to19-years/indicators/height-for-age) and the [2007 WHO weight reference](https://www.who.int/tools/growth-reference-data-for-5to19-years/indicators/weight-for-age-5to10-years). All monthly rows were checked against the [WHO AnthroPlus 1.1.0 reference data](https://github.com/WorldHealthOrganization/anthroplus/tree/v1.1.0/data-raw/growthstandards).
- The app follows the [Israel Ministry of Health growth reference policy](https://www.gov.il/BlobFolder/policy/bz16-2014/he/files_circulars_bz_BZ16_2014.pdf#page=2). See the [WHO AnthroPlus manual](https://www.who.int/docs/default-source/child-growth/growth-reference-5-19-years/who-anthroplus-manual.pdf) for age interpolation and how the reference changes from lying length to standing height.

Sprout accessed the WHO tables on 12 December 2026. The [2006 standards](https://www.who.int/publications/i/item/924154693X) draw on data from Brazil, Ghana, India, Norway, Oman, and the United States. The [2007 reference](https://www.who.int/tools/growth-reference-data-for-5to19-years) uses data from the United States National Center for Health Statistics and the WHO study for children under five.

Sprout’s MIT license covers the source code. The growth reference data remains subject to the [WHO dataset terms](https://www.who.int/about/policies/publishing/data-policy/terms-and-conditions). Sprout is an independent project.
