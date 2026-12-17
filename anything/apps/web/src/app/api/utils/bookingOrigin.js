/**
 * Where a booking was made, for vet_appointments.origin (0219). The app signs every request with a Bearer token; the
 * website uses the session cookie. 'pawpi_claude' and 'pawpi_chatgpt' are kept for when assistants can book.
 */
export const bookingOrigin = (request) =>
  /^bearer /i.test(request.headers.get("authorization") ?? "") ? "pawpi_app" : "pawpi_web";
