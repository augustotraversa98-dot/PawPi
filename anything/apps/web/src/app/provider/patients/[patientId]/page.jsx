import { useParams } from "react-router";
import ProviderShell from "../../components/ProviderShell";
import ClinicPatient from "../../components/ClinicPatient";

// /provider/patients/:patientId — one of the clinic's own patients with its whole history (clinic_patients), not the
// record a family shares (that one is /provider/pets/:petId/record).
export default function ProviderPatientPage() {
  const { patientId } = useParams();
  return (
    <ProviderShell active="clinical">
      {(providerId) => <ClinicPatient key={patientId} providerId={providerId} patientId={patientId} />}
    </ProviderShell>
  );
}
