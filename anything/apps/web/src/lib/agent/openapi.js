// OpenAPI 3.1 description of PawPi's public, read-only business directory (served at /openapi.json and named in the
// RFC 9727 API catalog at /.well-known/api-catalog). Describes only what exists: the directory search, one business's
// record, and the MCP endpoint. Keep in step with lib/sites/agentData.js (response shapes) and lib/sites/search.js
// (parameters).
import { SITE_URL } from "../brand/tokens.js";

const nullable = (schema) => ({ ...schema, type: [schema.type, "null"] });

const hours = {
  type: "array",
  items: {
    type: "object",
    properties: {
      day: { type: "string", enum: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] },
      closed: { type: "boolean" },
      ranges: {
        type: "array",
        items: { type: "object", properties: { opens: { type: "string", example: "09:00" }, closes: { type: "string", example: "18:00" } } },
      },
    },
  },
};

const product = {
  type: "object",
  properties: {
    name: { type: "string" },
    description: nullable({ type: "string" }),
    brand: nullable({ type: "string" }),
    category: nullable({ type: "string" }),
    price: nullable({ type: "number" }),
    currency: { type: "string", example: "ARS" },
    in_stock: { type: ["boolean", "null"], description: "true when PawPi knows it is in stock; null means ask the business." },
    stock_checked_at: nullable({ type: "string", format: "date-time", description: "When the business last confirmed its stock." }),
    image: nullable({ type: "string", format: "uri" }),
  },
};

const pet = {
  type: "object",
  description: "A pet for adoption or foster, with its own page to link.",
  properties: {
    name: { type: "string" },
    breed: nullable({ type: "string" }),
    sex: nullable({ type: "string", enum: ["male", "female", null] }),
    age_months: nullable({ type: "integer" }),
    size: nullable({ type: "string" }),
    looking_for: { type: "string", enum: ["adoption", "foster", "adoption_or_foster"] },
    urgent: { type: "boolean" },
    url: { type: "string", format: "uri" },
    story: nullable({ type: "string", description: "Full record only." }),
    good_with: { type: "object", description: "Full record only: true / false / null (unknown) for kids, cats and dogs." },
    vaccinations: nullable({ type: "string", enum: ["up_to_date", "partial", "unknown", null] }),
    adoption_fee: nullable({ type: "number" }),
    photos: { type: "array", items: { type: "string", format: "uri" } },
  },
};

const service = {
  type: "object",
  properties: {
    name: { type: "string" },
    description: nullable({ type: "string" }),
    duration_min: nullable({ type: "integer" }),
    price: nullable({ type: "number" }),
    currency: { type: "string", example: "ARS" },
  },
};

const freeAppointments = {
  type: "object",
  description: "Free appointment slots (same as the PawPi booking screen). Empty when none is free or the business takes no bookings in PawPi.",
  properties: {
    days: { type: "integer" },
    time_zone: { type: "string", example: "America/Argentina/Buenos_Aires" },
    more: { type: "boolean", description: "More free slots exist than are listed." },
    slots: {
      type: "array",
      items: {
        type: "object",
        properties: {
          start: { type: "string", format: "date-time" },
          end: { type: "string", format: "date-time" },
          local_date: { type: "string", example: "2026-12-14" },
          local_time: { type: "string", example: "09:00" },
          weekday: { type: "string", example: "mon" },
        },
      },
    },
  },
};

const rating = nullable({ type: "object", properties: { average: { type: "number" }, count: { type: "integer" } } });

export const OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "PawPi pet business directory",
    version: "1.0.0",
    description:
      "Public, read-only data of the pet businesses (vets, pet shops, walkers, groomers, daycare, shelters) that publish a site on PawPi, " +
      "mostly in Argentina. No key needed. The same data is available as MCP tools at /mcp.",
    contact: { email: "support@pawpi.info", url: `${SITE_URL}/support` },
  },
  servers: [{ url: SITE_URL }],
  paths: {
    "/sitios.json": {
      get: {
        operationId: "searchPetBusinesses",
        summary: "Search pet businesses by text, type, place and products in stock",
        parameters: [
          { name: "q", in: "query", schema: { type: "string", maxLength: 100 }, description: "Name, service, product, brand or category (Spanish or English)." },
          { name: "type", in: "query", schema: { type: "string" }, description: "Comma list of: vet, walker, daycare, shop, groomer, shelter." },
          { name: "lat", in: "query", schema: { type: "number" } },
          { name: "lng", in: "query", schema: { type: "number" } },
          { name: "radius_km", in: "query", schema: { type: "number", maximum: 200 }, description: "Needs lat and lng." },
          { name: "in_stock", in: "query", schema: { type: "boolean" }, description: "Only shops with a matching product in stock." },
          { name: "area", in: "query", schema: { type: "string", maxLength: 80 }, description: "A neighbourhood or city in words, matched against the business's addresses, e.g. Palermo." },
          { name: "adoption", in: "query", schema: { type: "boolean" }, description: "Only shelters and rescuers with pets for adoption or foster now." },
          { name: "free_on", in: "query", schema: { type: "string", format: "date" }, description: "Only businesses with a free appointment that day (business local time), up to 60 days ahead." },
          { name: "part_of_day", in: "query", schema: { type: "string", enum: ["any", "morning", "afternoon", "evening"] }, description: "With free_on." },
          { name: "at_time", in: "query", schema: { type: "string", pattern: "^\\d{2}:\\d{2}$" }, description: "With free_on: a slot starting within that hour, e.g. 09:00." },
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 20, default: 10 } },
        ],
        responses: {
          200: {
            description: "Matching businesses, nearest first when lat/lng are given.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    count: { type: "integer" },
                    results: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          slug: { type: "string" },
                          name: { type: "string" },
                          type: { type: "string" },
                          type_label: { type: "string" },
                          description: nullable({ type: "string" }),
                          url: { type: "string", format: "uri" },
                          data_url: { type: "string", format: "uri" },
                          address: nullable({ type: "string" }),
                          lat: nullable({ type: "number" }),
                          lng: nullable({ type: "number" }),
                          distance_km: nullable({ type: "number" }),
                          phone: nullable({ type: "string" }),
                          whatsapp: nullable({ type: "string" }),
                          rating,
                          matching_products: { type: "array", items: product },
                          matching_services: { type: "array", items: service },
                          pets_for_adoption: { type: "array", items: pet, description: "Shelters and rescuers: up to 5 pets available now, urgent first." },
                          free_appointments: { ...freeAppointments, description: "Only with free_on: that day's free slots (up to 6)." },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          400: { description: "Invalid parameters", content: { "application/json": { schema: { type: "object", properties: { error: { type: "string" } } } } } },
        },
      },
    },
    "/sitio/{slug}/data.json": {
      get: {
        operationId: "getPetBusiness",
        summary: "Everything one business publishes on PawPi",
        parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,79}$" } }],
        responses: {
          200: {
            description: "The business",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    slug: { type: "string" },
                    name: { type: "string" },
                    type: { type: "string" },
                    description: { type: "string" },
                    about: nullable({ type: "string" }),
                    url: { type: "string", format: "uri" },
                    whatsapp: nullable({ type: "string" }),
                    rating,
                    locations: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          name: nullable({ type: "string" }),
                          address: nullable({ type: "string" }),
                          lat: nullable({ type: "number" }),
                          lng: nullable({ type: "number" }),
                          phone: nullable({ type: "string" }),
                          opening_hours: hours,
                        },
                      },
                    },
                    services: { type: "array", items: service },
                    products: { type: "array", items: product },
                    pets_for_adoption: { type: "array", items: pet },
                    free_appointments: nullable({ ...freeAppointments, type: "object", description: "Free slots in the next 7 days (up to 12)." }),
                    schema_org: { type: "object", description: "The schema.org JSON-LD record of the site." },
                  },
                },
              },
            },
          },
          404: { description: "No live PawPi site with that slug" },
        },
      },
    },
  },
};
