/* The company's public contact details, in one place: footer, contact page, English site, structured data, legal texts.
   Leave a value empty when it is not known: empty ones are not shown anywhere. */
export const COMPANY = {
  /** the one public address; messages of the site's forms go to CONTACT_INBOX, or here without it */
  email: "hello@gereh.net",
  /** NEEDS OWNER: international format, e.g. "+98 21 …" */
  phone: "",
  /** NEEDS OWNER: ten digits */
  postalCode: "",
  address: {
    fa: { city: "تهران", street: "خیابان ولیعصر", /** NEEDS OWNER: number and floor */ detail: "بالاتر از پارک ساعی" },
    en: { city: "Tehran", street: "Valiasr St", detail: "", country: "Iran" },
  },
  hours: { fa: "شنبه تا چهارشنبه، ۹ تا ۱۸", en: "Saturday to Wednesday, 9:00–18:00 (Tehran time)" },
};
const join = (sep: string, ...parts: string[]) => parts.filter(Boolean).join(sep);
export const ADDRESS_FA = join("، ", COMPANY.address.fa.city, COMPANY.address.fa.street, COMPANY.address.fa.detail);
export const ADDRESS_EN = join(", ", COMPANY.address.en.detail, COMPANY.address.en.street, COMPANY.address.en.city, COMPANY.address.en.country);
export const TEL = "tel:" + COMPANY.phone.replace(/[^\d+]/g, "");
