// app/customers/new/page.jsx
import NewCustomerPage from "./NewCustomerPage";

export default function Page({ searchParams }) {
  const mode = (searchParams?.mode || "").toLowerCase();
  const codeFromQS = (searchParams?.code || "").trim();
  const source = searchParams?.source || "";
  const returnTo = searchParams?.returnTo || "/sale-order";

  return (
    <NewCustomerPage
      mode={mode}
      codeFromQS={codeFromQS}
      source={source}
      returnTo={returnTo}
    />
  );
}
