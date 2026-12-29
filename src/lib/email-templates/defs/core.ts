import { template, v } from './helpers';

const HELLO = 'Hello{{#if firstName}} {{firstName}}{{/if}},';
const SHOPPER_FOOTER = 'You are receiving this because you placed order {{orderNumber}}. Please do not forward it: the link shows your order.';
const PAY = [
  v('payAtDoor', 'Has something in it when the order is paid on delivery', 'yes'),
  v('onAccount', 'Has something in it when the order is put on the customer’s account', ''),
  v('payOnline', 'Has something in it when the order waits for an online payment', ''),
];
const FIRST = v('firstName', 'The customer’s first name, empty when we have none', 'Wanjiku');
const ORDER = v('orderNumber', 'The order number', 'ORD-000123');

export const ACCOUNT_TEMPLATES = [
  template({
    key: 'account_verification',
    domain: 'accounts',
    name: 'Confirm your email address',
    when: 'To a person who has just registered, to confirm their address.',
    variables: [v('recipientName', 'The person’s name', 'Wanjiku Mwangi'), v('validFor', 'How long the link works', '24 hours')],
    defaults: {
      subject: 'Confirm your email for {{tradingName}}',
      heading: 'Confirm your email',
      greeting: 'Hi {{recipientName}},',
      body: 'Confirm your email address to finish setting up your {{tradingName}} account.',
      cta: 'Confirm email address',
      footer: "This link expires in {{validFor}}. If you didn't create an account, you can ignore this email.",
    },
  }),
  template({
    key: 'account_password_reset',
    domain: 'accounts',
    name: 'Reset your password',
    when: 'To a person who asked to reset their password.',
    variables: [v('recipientName', 'The person’s name', 'Wanjiku Mwangi'), v('validFor', 'How long the link works', '1 hour')],
    defaults: {
      subject: 'Reset your {{tradingName}} password',
      heading: 'Reset your password',
      greeting: 'Hi {{recipientName}},',
      body: 'We received a request to reset the password for your {{tradingName}} account.',
      cta: 'Choose a new password',
      footer: "This link expires in {{validFor}} and can be used once. If you didn't ask to reset your password, ignore this email — your password won't change.",
    },
  }),
  template({
    key: 'account_created',
    domain: 'accounts',
    name: 'Your account is ready',
    when: 'To a person an administrator has given an account, with a temporary password.',
    variables: [v('recipientName', 'The person’s name', 'Wanjiku Mwangi')],
    adds: 'The sign-in details: their email address and the temporary password.',
    defaults: {
      subject: 'Your {{tradingName}} account is ready',
      heading: 'Your account is ready',
      greeting: 'Hi {{recipientName}},',
      body: "An administrator has created a {{tradingName}} account for you. Sign in with the details below. You'll be asked to choose your own password straight away.",
      cta: 'Sign in',
      footer: "For your security, the temporary password stops working once you change it. If you weren't expecting this account, contact your administrator.",
    },
  }),
];

export const SHOP_TEMPLATES = [
  template({
    key: 'shop_order_placed_customer',
    domain: 'shop',
    name: 'We have your order',
    when: 'To the shopper when they place an order on the web shop.',
    variables: [FIRST, ORDER, ...PAY],
    adds: 'The order number, how it is paid, each item and the totals.',
    defaults: {
      subject: 'We have your order {{orderNumber}}',
      heading: 'We have your order',
      greeting: HELLO,
      body: 'Thank you for ordering from {{tradingName}}. We have your order {{orderNumber}} and are holding the items for you.{{#if payAtDoor}} You pay when it arrives: please have the amount ready.{{/if}}{{#if onAccount}} It has been added to your account.{{/if}}{{#if payOnline}} It is confirmed when your payment is received, and we will write to you then.{{/if}}',
      cta: 'Follow your order',
      footer: SHOPPER_FOOTER,
    },
  }),
  template({
    key: 'shop_order_paid_customer',
    domain: 'shop',
    name: 'Payment received',
    when: 'To the shopper when their payment for a web shop order is received.',
    variables: [FIRST, ORDER],
    adds: 'The order number, the payment reference, how it was paid, each item and the totals.',
    defaults: {
      subject: 'Payment received for order {{orderNumber}}',
      heading: 'We have received your payment',
      greeting: HELLO,
      body: 'Thank you. Your payment for order {{orderNumber}} was received and {{tradingName}} is getting your order ready.',
      cta: 'Follow your order',
      footer: SHOPPER_FOOTER,
    },
  }),
  template({
    key: 'shop_order_placed_staff',
    domain: 'shop',
    name: 'A new order was placed',
    when: 'To your team when a web shop order is placed. Who is told is set under Email, Routing.',
    variables: [v('customerName', 'The customer’s name', 'Wanjiku Mwangi'), ORDER, ...PAY],
    adds: 'The customer’s contact details, each item and the total.',
    defaults: {
      subject: 'New web shop order {{orderNumber}} from {{customerName}}',
      heading: 'A new order was placed',
      greeting: 'Hello,',
      body: "{{customerName}} placed order {{orderNumber}} on the web shop. {{#if payAtDoor}}To be paid at the door.{{/if}}{{#if onAccount}}On the customer's account.{{/if}}{{#if payOnline}}Waiting for payment.{{/if}}",
      cta: 'Open Web Shop Orders',
      footer: 'You are receiving this because you are told about web shop orders (order {{orderNumber}}).',
    },
  }),
  template({
    key: 'shop_order_paid_staff',
    domain: 'shop',
    name: 'An order was paid',
    when: 'To your team when a web shop order is paid. Who is told is set under Email, Routing.',
    variables: [v('customerName', 'The customer’s name', 'Wanjiku Mwangi'), ORDER, v('total', 'The order total', '4,250.00')],
    adds: 'The customer’s contact details, how it was paid, each item and the total.',
    defaults: {
      subject: 'Order {{orderNumber}} is paid ({{total}})',
      heading: 'An order was paid',
      greeting: 'Hello,',
      body: '{{customerName}} paid for order {{orderNumber}} on the web shop. It is ready to be prepared.',
      cta: 'Open Web Shop Orders',
      footer: 'You are receiving this because you are told about web shop orders (order {{orderNumber}}).',
    },
  }),
  template({
    key: 'shop_cart_reminder',
    domain: 'shop',
    name: 'A cart was left behind',
    when: 'To a shopper who left items in their cart, at most once a week.',
    variables: [FIRST, v('itemWord', '“an item” or “some items”', 'some items'), v('stopUrl', 'The link that stops these reminders', 'https://shop.example/cart/reminders-off')],
    adds: 'The items left in the cart.',
    defaults: {
      subject: 'You left something in your cart at {{tradingName}}',
      heading: 'Your cart is waiting',
      greeting: HELLO,
      body: 'You left {{itemWord}} in your cart at {{tradingName}}. Nothing is held for you until you check out, so stock and prices may change. Prices are shown again when you open your cart.',
      cta: 'Return to your cart',
      footer: 'We send at most one of these a week, and only when a cart is left. To stop them: {{stopUrl}}',
    },
  }),
];

export const QUOTE_TEMPLATES = [
  template({
    key: 'quote_sent',
    domain: 'quotes',
    name: 'A quotation for the customer',
    when: 'To the customer when staff send a quote from Sales Quotes.',
    variables: [
      v('quoteNumber', 'The quote number', 'QT-000045'),
      v('currency', 'The currency', 'the currency'),
      v('total', 'The quote total', '12,400.00'),
      v('validUntil', 'The date the quote is valid until, empty when none', '30 December 2026'),
      v('notes', 'The note written on the quote for the customer, empty when none', 'Delivery is free within Nairobi.'),
      v('contacts', 'The business emails shown on the quote, empty when none', 'sales@example.co.ke'),
      v('acceptUrl', 'The link where the customer responds, empty when there is none', 'https://shop.example/quote/abc'),
    ],
    adds: 'The quotation as a PDF attachment.',
    defaults: {
      subject: '{{tradingName}} quotation {{quoteNumber}}',
      heading: '{{tradingName}}',
      body: 'Your quotation {{quoteNumber}} totals {{currency}} {{total}}.\n\n{{#if validUntil}}Valid until {{validUntil}}.\n\n{{/if}}{{#if notes}}{{notes}}\n\n{{/if}}{{#if contacts}}Questions? Contact {{contacts}}.\n\n{{/if}}This quotation is not a tax invoice and does not confirm receipt of funds.',
      cta: '{{#if acceptUrl}}Review and respond to this quote{{/if}}',
    },
  }),
  template({
    key: 'proforma_send',
    domain: 'quotes',
    name: 'A proforma invoice for the customer',
    when: 'To the customer when staff email the proforma invoice of a quote. It goes to the same people as the quotation (Email, Routing).',
    variables: [
      v('proformaNumber', 'The proforma invoice number', 'PRO-26-0000000012'),
      v('quoteNumber', 'The number of the quote it was made from, empty for a proforma invoice raised on its own', 'QT-000045'),
      v('currency', 'The currency', 'the currency'),
      v('total', 'The amount to pay', '12,400.00'),
      v('validUntil', 'The date it stands until, empty when none', '30 December 2026'),
      v('contacts', 'The business emails shown on the document, empty when none', 'sales@example.co.ke'),
    ],
    adds: 'The proforma invoice as a PDF attachment, with the bank details to pay into.',
    defaults: {
      subject: '{{tradingName}} proforma invoice {{proformaNumber}}',
      heading: '{{tradingName}}',
      body: 'Please find attached proforma invoice {{proformaNumber}}{{#if quoteNumber}} for quotation {{quoteNumber}}{{/if}}. The amount to pay is {{currency}} {{total}}.\n\n{{#if validUntil}}It stands until {{validUntil}}.\n\n{{/if}}{{#if contacts}}Questions? Contact {{contacts}}.\n\n{{/if}}This is not a tax invoice. Your tax invoice follows once your order is confirmed.',
      cta: '',
    },
  }),
  template({
    key: 'quote_accepted_staff',
    domain: 'quotes',
    name: 'A customer accepted a quote',
    when: 'To your team when a customer accepts a quote from the link in their email. Who is told is set under Email, Routing.',
    variables: [
      v('customerName', 'The customer’s name', 'Wanjiku Mwangi'),
      v('quoteNumber', 'The quote number', 'QT-000045'),
      v('needsAction', 'Has something in it when someone has to act on the acceptance', 'yes'),
      v('what', 'What happened, in a sentence or two', 'Wanjiku Mwangi accepted quotation QT-000045 for 12,400.00. It became sales order SO-000081.'),
      v('next', 'What the person should do next', 'Nothing is needed unless you want to change it.'),
      v('link', 'The link to the quote, empty when the site address is not known', 'https://shop.example/admin/quotes'),
    ],
    defaults: {
      subject: '{{customerName}} accepted quotation {{quoteNumber}}{{#if needsAction}}: action needed{{/if}}',
      heading: '{{tradingName}}',
      body: '{{what}}\n\n{{next}}',
      cta: '{{#if link}}Open the quote{{/if}}',
    },
  }),
  template({
    key: 'shop_quote_request_customer',
    domain: 'quotes',
    name: 'We have your quote request',
    when: 'To a shopper after they ask for a quote on the web shop.',
    variables: [FIRST, v('quoteNumber', 'The request number', 'QT-000046')],
    adds: 'What was asked for, the day it is needed and the price as it stands.',
    defaults: {
      subject: 'We have your quote request {{quoteNumber}}',
      heading: 'We have your quote request',
      greeting: HELLO,
      body: 'Thank you. We will check your request {{quoteNumber}} and send you the quote with the price. Nothing is ordered or charged until you accept it.',
      cta: 'Visit {{tradingName}}',
      footer: "You are receiving this because a quote was requested for {{quoteNumber}} on {{tradingName}}'s web shop.",
    },
  }),
  template({
    key: 'shop_quote_request_staff',
    domain: 'quotes',
    name: 'A shopper asked for a quote',
    when: 'To your team when a shopper asks for a quote on the web shop. Who is told is set under Email, Routing.',
    variables: [v('customerName', 'The shopper’s name', 'Wanjiku Mwangi'), v('quoteNumber', 'The request number', 'QT-000046')],
    adds: 'The shopper’s contact details, what was asked for, the day it is needed, their message and the total.',
    defaults: {
      subject: 'New quote request {{quoteNumber}} from {{customerName}}',
      heading: 'A shopper asked for a quote',
      greeting: 'Hello,',
      body: '{{customerName}} asked for a quote on the web shop. It is waiting in Sales Quotes as a draft: check the price, send it, and when they accept it becomes an order.',
      cta: 'Open Sales Quotes',
      footer: 'You are receiving this because a quote was requested on your web shop.',
    },
  }),
];

export const INVOICE_TEMPLATES = [
  template({
    key: 'invoice_send',
    domain: 'invoices',
    name: 'An invoice for the customer',
    when: 'To the customer when staff email a tax invoice, a proforma invoice or the delivery service invoice.',
    fields: ['subject', 'greeting', 'body'],
    variables: [
      v('customerName', 'The customer’s name', 'Wanjiku Mwangi'),
      v('orderNumber', 'The order number', 'ORD-000123'),
      v('documentKind', 'What kind of document it is, in a few words', 'tax invoice'),
      v('subjectKind', 'The document’s name for the subject line', 'Tax Invoice'),
      v('documentTitle', 'The document’s title', 'Tax Invoice'),
      v('invoiceNumber', 'The document number', 'INV-000123'),
      v('total', 'The document total with its currency', '4,250.00'),
    ],
    adds: 'Your business details, a table of the items and totals, where it ships, how to pay, the footer set under Selling documents, and the invoice as a PDF attachment.',
    defaults: {
      subject: '{{tradingName}} {{subjectKind}} {{invoiceNumber}}',
      greeting: 'Dear {{customerName}},',
      body: 'Your {{documentKind}} for order {{orderNumber}}.\n\nPlease find attached your {{documentTitle}} {{invoiceNumber}} totaling {{total}}.',
    },
  }),
];

export const NEWSLETTER_TEMPLATES = [
  template({
    key: 'newsletter_confirm',
    domain: 'newsletter',
    name: 'Confirm your subscription',
    when: 'To a person who asked for the newsletter. Nothing else is sent until they confirm.',
    defaults: {
      subject: 'Confirm your subscription to {{tradingName}}',
      heading: 'Confirm your subscription',
      greeting: 'Hello,',
      body: 'Someone (we hope you) asked for news from {{tradingName}}. Confirm to start receiving it.',
      cta: 'Confirm subscription',
      footer: "If you didn't ask for this, ignore this email and nothing will be sent to you.",
    },
  }),
  template({
    key: 'newsletter_message',
    domain: 'newsletter',
    name: 'The wording around each newsletter',
    when: 'With every newsletter you send. The newsletter’s own subject and text are written when you send it.',
    fields: ['subject', 'cta', 'footer'],
    variables: [v('campaignSubject', 'The subject written for this newsletter', 'December offers')],
    adds: 'The newsletter’s heading and text, written when it is sent.',
    defaults: {
      subject: '{{campaignSubject}}',
      cta: 'Unsubscribe',
      footer: 'You are receiving this because you asked for news from {{tradingName}}.',
    },
  }),
];

export const OPERATIONS_TEMPLATES = [
  template({
    key: 'order_sla_late',
    domain: 'operations',
    name: 'Orders have waited too long',
    when: 'To the people on the order target list when orders pass their time targets, and again when they still have not moved.',
    variables: [
      v('many', '“1 order has” or “5 orders have”', '5 orders have'),
      v('escalated', 'Has something in it when this is the second warning', ''),
    ],
    adds: 'The oldest late orders, the stage each is in and how long it has waited.',
    defaults: {
      subject: '{{#if escalated}}{{many}} still not moved on{{else}}{{many}} waited too long{{/if}} · {{tradingName}}',
      heading: '{{#if escalated}}{{many}} still not moved on{{else}}{{many}} waited too long{{/if}}',
      greeting: 'Hello,',
      body: '{{#if escalated}}These orders were reported late earlier and are still in the same stage. Please look at them now.{{else}}These orders have been in one stage for longer than its target. Open Orders, then Order flow, to see and acknowledge them.{{/if}}',
      cta: 'Open orders',
      footer: 'You are receiving this because your address is on the order target list.',
    },
  }),
];

export const CRM_TEMPLATES = [
  template({
    key: 'crm_campaign_message',
    domain: 'crm',
    name: 'A campaign email',
    when: 'To each customer who has agreed to email, when the business sends a campaign by email.',
    variables: [
      v('name', 'The first name of the person it is sent to', 'Wanjiru'),
      v('subject', 'The subject the campaign was written with', 'New stock this week'),
      v('message', 'The words of the campaign, as written for it', 'We have fresh maize flour and rice in. Come by or order on the shop.'),
    ],
    defaults: {
      subject: '{{subject}}',
      heading: '',
      greeting: 'Hello {{name}},',
      body: '{{message}}',
      cta: '',
      footer: '{{tradingName}}. Reply to this email if you do not want more of these.',
    },
  }),
  template({
    key: 'crm_survey_invite',
    domain: 'crm',
    name: 'A survey for a customer',
    when: 'To a customer who has agreed to email, with the link to answer a short survey, for example after a case is resolved.',
    variables: [
      v('name', 'The name of the person it is sent to', 'Wanjiru'),
      v('intro', 'The words the survey opens with, as written for it', 'We would like to know how we did. It takes a minute.'),
    ],
    defaults: {
      subject: 'How did we do?',
      heading: 'How did we do?',
      greeting: 'Hello {{name}},',
      body: '{{intro}}',
      cta: 'Answer the questions',
      footer: 'Thank you, {{tradingName}}',
    },
  }),
  template({
    key: 'crm_conversation_reply',
    domain: 'crm',
    name: 'A reply from the inbox',
    when: 'To a customer when someone on the team answers their email from the inbox.',
    variables: [
      v('message', 'The words the team member wrote', 'Thank you for writing. The bags will reach you on Thursday.'),
      v('subject', 'The subject of the conversation', 'Torn bags on my order'),
      v('agent', 'The name of the team member who replied', 'Njeri'),
    ],
    defaults: {
      subject: '{{subject}}',
      heading: '',
      greeting: '',
      body: '{{message}}',
      cta: '',
      footer: '{{agent}}, {{tradingName}}',
    },
  }),
];
