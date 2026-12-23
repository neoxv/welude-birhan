# Member Numbers use an English Section letter, the year joined, and four digits

Member Numbers look like `C190001`: the Section letter (C, J, I, Y or A) when the number is issued, the two-digit Ethiopian year the person joined, and a four-digit sequence. Numbers are printed on cards and never change, so this is hard to revisit.

## Considered Options

- **Age at registration**, which is what the school's own example ("youth aged 20 → ወ20001") describes. Rejected because an age is out of date within a year.
- **Ge'ez section letters**, as in SRS v2.0. Rejected to keep Amharic out of identifiers and settings.
- **Three-digit sequence**, as in SRS v2.0. Rejected because it allows only 999 people per Section per year, which a bulk import of paper records could exceed.
