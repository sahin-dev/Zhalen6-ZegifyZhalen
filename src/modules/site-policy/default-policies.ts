const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

const contact = () =>
  escapeHtml(process.env.SUPPORT_EMAIL ?? 'support@example.com');

export const defaultPrivacyPolicy = () => `<h1>Privacy Policy</h1>
<p><strong>Last updated: October 3, 2026</strong></p>
<p>Zegify operates an online marketplace. This policy explains what information we collect, why we use it, who receives it, how long it is kept, and the choices available to you.</p>
<h2>Information we collect</h2>
<ul><li>Account and contact details such as name, email address, phone number, profile image, and delivery or business address.</li><li>Marketplace activity such as products, favorites, cart contents, orders, reviews, support requests, and messages.</li><li>Seller verification and business documents when a seller applies to trade.</li><li>Payment status and transaction identifiers. Card details are entered into and processed by our payment processor; Zegify does not store complete card numbers.</li><li>Technical and security information needed to operate, protect, and troubleshoot the service.</li></ul>
<h2>How we use information</h2>
<p>We use information to create and secure accounts, provide marketplace and communication features, fulfill orders, process payments and refunds, verify sellers, provide support, prevent fraud and abuse, moderate content, and comply with law.</p>
<h2>Sharing</h2>
<p>Information is shared only as needed with the buyer or seller involved in a transaction, payment and infrastructure providers acting for us, and authorities where legally required. We do not sell personal information.</p>
<h2>Retention and deletion</h2>
<p>Account data is retained while the account is active. You can delete your account in the app or use the public account-deletion page. Profile data and user-generated content are deleted or anonymized. Limited transaction records may be retained where required for tax, accounting, fraud prevention, dispute resolution, or other legal obligations.</p>
<h2>Security and choices</h2>
<p>We use access controls, encrypted network transport, password hashing, and service-provider safeguards. You may update your profile, remove your own reviews, block users, report content, or request account deletion.</p>
<h2>Contact</h2><p>Privacy questions can be sent to <a href="mailto:${contact()}">${contact()}</a>.</p>`;

export const defaultTermsPolicy = () => `<h1>Terms and Conditions</h1>
<p><strong>Last updated: October 3, 2026</strong></p>
<p>By creating an account or using Zegify, you agree to these terms and the Privacy Policy.</p>
<h2>Accounts and marketplace transactions</h2>
<p>Provide accurate information, protect your credentials, and use the service only where legally permitted. Buyers and sellers are responsible for the accuracy of order, product, delivery, and business information they provide.</p>
<h2>User-generated content and conduct</h2>
<p>Messages, reviews, product listings, images, and profile content must be lawful and relevant. You must not post harassment, threats, hate, sexual or exploitative content, scams, impersonation, spam, illegal goods, intellectual-property violations, private information, or content that endangers others.</p>
<p>Zegify may review reports and remove content, restrict messaging, suspend sellers, or block or close accounts that violate these rules. Use the in-app report and block controls to flag abuse. Contact local emergency services where immediate safety is at risk.</p>
<h2>Payments and refunds</h2>
<p>Physical-goods payments and refunds are processed under the checkout terms shown with an order. Payment providers may apply their own terms. Seller advertising or digital promotion purchases are not offered in the store-distributed app unless processed through the store's required billing system.</p>
<h2>Termination</h2>
<p>You may stop using Zegify and delete your account at any time. We may restrict access when reasonably necessary for security, legal compliance, fraud prevention, or enforcement of these terms.</p>
<h2>Contact</h2><p>Questions or complaints can be sent to <a href="mailto:${contact()}">${contact()}</a>.</p>`;
