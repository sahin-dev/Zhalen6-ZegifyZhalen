from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    KeepTogether,
    PageBreak,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "output" / "pdf" / "zegify-api-handoff.pdf"
OUTPUT.parent.mkdir(parents=True, exist_ok=True)

PAGE_WIDTH, PAGE_HEIGHT = A4
NAVY = colors.HexColor("#14213D")
BLUE = colors.HexColor("#2563EB")
PALE_BLUE = colors.HexColor("#EFF6FF")
PALE_GRAY = colors.HexColor("#F6F7F9")
GREEN = colors.HexColor("#15803D")
TEXT = colors.HexColor("#1F2937")
MUTED = colors.HexColor("#64748B")

styles = getSampleStyleSheet()
styles.add(
    ParagraphStyle(
        name="CoverTitle",
        parent=styles["Title"],
        fontName="Helvetica-Bold",
        fontSize=27,
        leading=33,
        textColor=NAVY,
        alignment=TA_CENTER,
        spaceAfter=14,
    )
)
styles.add(
    ParagraphStyle(
        name="Subtitle",
        parent=styles["Normal"],
        fontSize=12,
        leading=18,
        textColor=MUTED,
        alignment=TA_CENTER,
        spaceAfter=18,
    )
)
styles.add(
    ParagraphStyle(
        name="H1Custom",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=19,
        leading=24,
        textColor=NAVY,
        spaceBefore=4,
        spaceAfter=10,
    )
)
styles.add(
    ParagraphStyle(
        name="H2Custom",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=13,
        leading=17,
        textColor=BLUE,
        spaceBefore=8,
        spaceAfter=5,
    )
)
styles.add(
    ParagraphStyle(
        name="BodyCustom",
        parent=styles["BodyText"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=14,
        textColor=TEXT,
        spaceAfter=7,
    )
)
styles.add(
    ParagraphStyle(
        name="SmallCustom",
        parent=styles["BodyText"],
        fontName="Helvetica",
        fontSize=8.2,
        leading=11.5,
        textColor=TEXT,
    )
)
styles.add(
    ParagraphStyle(
        name="TableLabel",
        parent=styles["SmallCustom"],
        fontName="Helvetica-Bold",
        textColor=colors.white,
    )
)
styles.add(
    ParagraphStyle(
        name="CodeCustom",
        fontName="Courier",
        fontSize=7.4,
        leading=10.2,
        leftIndent=7,
        rightIndent=7,
        textColor=colors.HexColor("#111827"),
        backColor=PALE_GRAY,
        borderColor=colors.HexColor("#D1D5DB"),
        borderWidth=0.5,
        borderPadding=7,
        spaceBefore=5,
        spaceAfter=8,
    )
)


def footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(colors.HexColor("#E2E8F0"))
    canvas.line(18 * mm, 14 * mm, PAGE_WIDTH - 18 * mm, 14 * mm)
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(MUTED)
    canvas.drawString(18 * mm, 9 * mm, "Zegify API handoff - generated 2026-09-30")
    canvas.drawRightString(
        PAGE_WIDTH - 18 * mm, 9 * mm, f"Page {doc.page}"
    )
    canvas.restoreState()


def p(text, style="BodyCustom"):
    return Paragraph(text, styles[style])


def endpoint(method, path, role, success):
    safe_path = path.replace("&", "&amp;")
    return Table(
        [
            [p(f"<b>{method}</b>", "SmallCustom"), p(safe_path, "SmallCustom")],
            [p("Role", "SmallCustom"), p(role, "SmallCustom")],
            [p("Success", "SmallCustom"), p(success, "SmallCustom")],
        ],
        colWidths=[28 * mm, 132 * mm],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), PALE_BLUE),
                ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
                ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#E2E8F0")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        ),
    )


story = [
    Spacer(1, 36 * mm),
    p("ZEGIFY", "Subtitle"),
    p("Seller Orders, Top Deals<br/>and Buyer Favorites", "CoverTitle"),
    p(
        "Backend contract, mock-data guide, and Flutter integration notes",
        "Subtitle",
    ),
    Spacer(1, 8 * mm),
    Table(
        [
            [p("API base URL", "TableLabel"), p("http://10.10.28.200:3000/api/v1", "SmallCustom")],
            [p("Authentication", "TableLabel"), p("Bearer access token", "SmallCustom")],
            [p("Verification", "TableLabel"), p("Production build and live HTTP requests passed", "SmallCustom")],
        ],
        colWidths=[42 * mm, 110 * mm],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), NAVY),
                ("TEXTCOLOR", (0, 0), (0, -1), colors.white),
                ("BACKGROUND", (1, 0), (1, -1), PALE_GRAY),
                ("BOX", (0, 0), (-1, -1), 0.8, NAVY),
                ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ]
        ),
    ),
    Spacer(1, 12 * mm),
    p(
        "Outcome: the seller order HTTP 500 is fixed, deterministic status fixtures are available, top-deal ranking is implemented, and buyer favorites support add, list, and delete.",
        "BodyCustom",
    ),
    PageBreak(),
    p("1. Seller order API", "H1Custom"),
    endpoint("GET", "/orders/mine?page=1&limit=100", "SELLER or BUYER", "200 OK"),
    Spacer(1, 4 * mm),
    p(
        "For sellers, the query is scoped to orders containing items owned by the authenticated seller. It returns a paginated object with <b>data</b> and <b>meta</b>. Safe buyer profile fields are included as <b>user</b> for seller presentation screens.",
    ),
    p("Supported status values", "H2Custom"),
    Table(
        [
            ["pending", "accepted", "cancelled"],
            ["waiting_for_admin_approval", "approved", "rejected"],
            ["completed", "", ""],
        ],
        colWidths=[53 * mm, 53 * mm, 53 * mm],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), PALE_GRAY),
                ("TEXTCOLOR", (0, 0), (-1, -1), TEXT),
                ("FONTNAME", (0, 0), (-1, -1), "Helvetica"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.2),
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ("INNERGRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#CBD5E1")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        ),
    ),
    p("Root cause and fix", "H2Custom"),
    p(
        "The running service selected the payment relation with a newly generated Prisma field, but the matching database migration had not been deployed. PostgreSQL rejected that select and Nest returned HTTP 500. The Stripe migration was deployed, the query now returns HTTP 200, and production import paths were normalized so start:prod can load the compiled modules.",
    ),
    p("Mock data", "H2Custom"),
    p(
        "The seed now creates seller-visible orders for every status. A compact response fixture is available at <b>docs/mock-responses/seller-orders.json</b>.",
    ),
    PageBreak(),
    p("2. Seller top deals", "H1Custom"),
    endpoint("GET", "/sellers/me/top-deals?page=1&limit=5", "SELLER", "200 OK"),
    Spacer(1, 4 * mm),
    p(
        "Products are ranked by accumulated order value (item unit price multiplied by quantity), highest first. Units sold is the tie-breaker. Only financially meaningful order states count: waiting_for_admin_approval, approved, and completed. The seller home requests five records; View All paginates the same endpoint.",
    ),
    Preformatted(
        '''{
  "data": [{
    "rank": 1,
    "product": { "id": "...", "title": "Wireless Headphones" },
    "units_sold": 5,
    "order_count": 3,
    "order_value": 649.95,
    "gross_revenue": 649.95
  }],
  "meta": {
    "total_products": 1,
    "page": 1,
    "limit": 5,
    "totalPages": 1,
    "sorted_by": "order_value_desc",
    "included_order_statuses": ["waiting_for_admin_approval", "approved", "completed"]
  }
}''',
        styles["CodeCustom"],
    ),
    p("3. Buyer favorites", "H1Custom"),
    KeepTogether(
        [
            endpoint("GET", "/favorites?page=1&limit=10", "BUYER", "200 OK"),
            Spacer(1, 2 * mm),
            endpoint("POST", "/favorites/:productId", "BUYER", "201 Created"),
            Spacer(1, 2 * mm),
            endpoint("DELETE", "/favorites/:productId", "BUYER", "200 OK"),
        ]
    ),
    Spacer(1, 4 * mm),
    p(
        "Add and delete are idempotent. Only verified products can be added. The server always takes the buyer identity from the JWT and never accepts a user ID from the client. List responses use the standard paginated shape and set is_favorite to true on each product.",
    ),
    PageBreak(),
    p("4. Flutter/Dio integration", "H1Custom"),
    p(
        "The attached Flutter repository was not present in the available workspace, so these methods are provided as a drop-in contract for the existing authenticated Dio client.",
    ),
    Preformatted(
        '''Future<Map<String, dynamic>> getSellerOrders() async {
  final response = await dio.get(
    '/orders/mine',
    queryParameters: {'page': 1, 'limit': 100},
  );
  return Map<String, dynamic>.from(response.data);
}

Future<Map<String, dynamic>> getTopDeals(int page, int limit) async {
  final response = await dio.get(
    '/sellers/me/top-deals',
    queryParameters: {'page': page, 'limit': limit},
  );
  return Map<String, dynamic>.from(response.data);
}

Future<Map<String, dynamic>> getFavorites() async {
  final response = await dio.get('/favorites');
  return Map<String, dynamic>.from(response.data);
}

Future<void> addFavorite(String id) async {
  await dio.post('/favorites/$id');
}

Future<void> removeFavorite(String id) async {
  await dio.delete('/favorites/$id');
}''',
        styles["CodeCustom"],
    ),
    p("State behavior", "H2Custom"),
    p(
        "Load favorites after buyer authentication. Keep a Set<String> of product IDs, update it optimistically when the heart button is tapped, and roll back on request failure. Seller home requests top deals with page=1 and limit=5. View All loads subsequent pages using meta.hasNextPage. Fetch seller orders with limit=100 before grouping them into status tabs.",
    ),
    p("Development accounts", "H2Custom"),
    Table(
        [
            ["Role", "Email", "Password"],
            ["Seller", "seller@zegify.local", "Zegify123!"],
            ["Buyer", "buyer@zegify.local", "Zegify123!"],
        ],
        colWidths=[32 * mm, 78 * mm, 50 * mm],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), NAVY),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("BACKGROUND", (0, 1), (-1, -1), PALE_GRAY),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("BOX", (0, 0), (-1, -1), 0.6, NAVY),
                ("INNERGRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5E1")),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        ),
    ),
    Spacer(1, 5 * mm),
    p(
        "Verification result: seller orders returned HTTP 200 with all seven statuses; top deals returned HTTP 200; favorite add returned 201; list and delete returned 200.",
        "BodyCustom",
    ),
]

doc = SimpleDocTemplate(
    str(OUTPUT),
    pagesize=A4,
    rightMargin=18 * mm,
    leftMargin=18 * mm,
    topMargin=18 * mm,
    bottomMargin=20 * mm,
    title="Zegify API Handoff",
    author="OpenAI Codex",
    subject="Seller orders, top deals, and buyer favorites",
)
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print(OUTPUT)
