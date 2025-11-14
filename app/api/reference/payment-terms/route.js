// app/api/reference/payment-terms/route.js
import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { client } = await slLogin();

    const tries = [
      // نطلب كل الحقول المحتملة
      `/PaymentTermsTypes?$select=GroupNumber,GroupNum,GroupCode,Code,Value,PaymentTermsGroupName,GroupName,PymntGroup,InstalNo,NumberOfInstallments,NumOfInstallments&$top=200`,
      `/PaymentTermsTypes?$top=200`,
    ];

    let last = null;
    for (const url of tries) {
      try {
        last = await client.get(url);
        if (last.status === 200 && Array.isArray(last.data?.value)) {
          const rows = last.data.value.map((r) => {
            const GroupNum =
              Number(r.GroupNumber ?? r.GroupNum ?? r.GroupCode ?? r.Code ?? r.Value ?? 0) || 0;

            const PymntGroup = String(
              r.PaymentTermsGroupName ?? r.GroupName ?? r.PymntGroup ?? r.Name ?? r.Description ?? ""
            ).trim();

            const InstalNoRaw =
              r.InstalNo ?? r.NumberOfInstallments ?? r.NumOfInstallments ?? r.Installments;
            const InstalNo = Number(InstalNoRaw);
            return {
              GroupNum,
              PymntGroup,
              InstalNo: Number.isFinite(InstalNo) && InstalNo > 0 ? InstalNo : null,
            };
          }).filter((x) => x.GroupNum > 0);

          rows.sort((a, b) => a.GroupNum - b.GroupNum);
          return new Response(
            JSON.stringify({ ok: true, rows }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      } catch {}
    }

    return new Response(
      JSON.stringify({ ok: false, rows: [], error: "Failed to read PaymentTermsTypes" }),
      { status: 500 }
    );
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e?.message || String(e) }), { status: 500 });
  }
}
