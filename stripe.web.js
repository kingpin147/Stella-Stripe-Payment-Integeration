import { Permissions, webMethod } from "wix-web-module";
import Stripe from "stripe";
import wixData from 'wix-data';

// Helper function to log to the CMS 'logs' collection
async function logToCMS(functionName, logType, message, details = {}) {
    try {
        const logEntry = {
            timestamp: new Date(),
            functionName,
            logType,
            message,
            details: JSON.parse(JSON.stringify(details)), // Ensure JSON-serializable
        };
        await wixData.insert('logs', logEntry);
        console.log(`Logged to CMS: ${functionName} - ${logType} - ${message}`);
    } catch (error) {
        console.error('Failed to log to CMS:', error);
    }
}

export const getStripeCheckout = webMethod(
    Permissions.Anyone,
    // **FIX 1: Added shippingCost parameter**
    async (apiKey, lineItems, wixTransactionId, shippingName, shippingPhone, shippingAddress, email, currency, successUrl, cancelUrl, shippingCost) => {
        await logToCMS('getStripeCheckout', 'INFO', 'Received getStripeCheckout request', {
            apiKey: apiKey ? '****' + apiKey.slice(-4) : null,
            lineItems,
            wixTransactionId,
            shippingCost, // Added for logging
        });

        try {
            // Validate inputs
            if (!apiKey || typeof apiKey !== 'string') {
                const errorMsg = 'Invalid or missing API key';
                await logToCMS('getStripeCheckout', 'ERROR', errorMsg, { apiKey: apiKey ? '****' + apiKey.slice(-4) : null });
                throw new Error(errorMsg);
            }
            if (!Array.isArray(lineItems) || lineItems.length === 0) {
                const errorMsg = 'Invalid or empty lineItems';
                await logToCMS('getStripeCheckout', 'ERROR', errorMsg, { lineItems, wixTransactionId });
                throw new Error(errorMsg);
            }
            if (lineItems.length > 100) {
                const errorMsg = 'Exceeded maximum of 100 line items for payment mode';
                await logToCMS('getStripeCheckout', 'ERROR', errorMsg, { lineItems, wixTransactionId });
                throw new Error(errorMsg);
            }
            if (lineItems.length > 30) {
                await logToCMS('getStripeCheckout', 'WARN', 'High number of line items; consider consolidation', {
                    lineItemCount: lineItems.length,
                    wixTransactionId,
                });
            }
            if (!wixTransactionId || typeof wixTransactionId !== 'string') {
                const errorMsg = 'Invalid or missing wixTransactionId';
                await logToCMS('getStripeCheckout', 'ERROR', errorMsg, { wixTransactionId });
                throw new Error(errorMsg);
            }
            if (!shippingName || !shippingAddress || !email || !currency) {
                const errorMsg = 'Missing required customer or shipping details';
                await logToCMS('getStripeCheckout', 'ERROR', errorMsg, { shippingName, shippingAddress, email, currency, wixTransactionId });
                throw new Error(errorMsg);
            }

            const stripe = new Stripe(apiKey);

            const customer = await stripe.customers.create({
                email,
                name: shippingName,
                phone: shippingPhone,
                address: {
                    line1: shippingAddress.line1,
                    city: shippingAddress.city,
                    state: shippingAddress.state,
                    postal_code: shippingAddress.postal_code,
                    country: shippingAddress.country,
                },
                shipping: {
                    name: shippingName,
                    phone: shippingPhone,
                    address: {
                        line1: shippingAddress.line1,
                        city: shippingAddress.city,
                        state: shippingAddress.state,
                        postal_code: shippingAddress.postal_code,
                        country: shippingAddress.country,
                    },
                },
            });

            const line_items = await Promise.all(
                lineItems.map(async (item) => {
                    // Validate item fields
                    if (!item.name || !item.quantity || !item.price) {
                        const errorMsg = 'Invalid item data';
                        await logToCMS('getStripeCheckout', 'ERROR', errorMsg, { item, wixTransactionId });
                        throw new Error(errorMsg);
                    }
                    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
                        const errorMsg = 'Quantity must be a positive integer';
                        await logToCMS('getStripeCheckout', 'ERROR', errorMsg, { item, wixTransactionId });
                        throw new Error(errorMsg);
                    }

                    // **FIX 2: Removed * 100. Price is already in pence.**
                    const unitAmount = Math.round(parseFloat(item.price));

                    if (isNaN(unitAmount) || unitAmount <= 0) {
                        const errorMsg = 'Invalid price';
                        await logToCMS('getStripeCheckout', 'ERROR', errorMsg, { item, wixTransactionId });
                        throw new Error(errorMsg);
                    }
                    const priceId = await createStripePrice(apiKey, item.name, unitAmount, currency);
                    await logToCMS('getStripeCheckout', 'INFO', 'Created Stripe price', {
                        priceId,
                        item,
                        wixTransactionId,
                    });
                    return {
                        price: priceId,
                        quantity: item.quantity,
                    };
                })
            );

            // **FIX 3: Added block to handle shipping cost**
            if (shippingCost && parseFloat(shippingCost) > 0) {
                const shippingAmount = Math.round(parseFloat(shippingCost)); // Already in pence
                if (shippingAmount > 0) {
                    const shippingPriceId = await createStripePrice(apiKey, "Shipping", shippingAmount, currency);
                    line_items.push({
                        price: shippingPriceId,
                        quantity: 1,
                    });
                    await logToCMS('getStripeCheckout', 'INFO', 'Added shipping line item', { shippingAmount, wixTransactionId });
                }
            }
            // **End of FIX 3**

            const session = await stripe.checkout.sessions.create({
                customer: customer.id,
                line_items,
                mode: 'payment',
                success_url: successUrl,
                cancel_url: cancelUrl,
                billing_address_collection: 'auto',
                metadata: {
                    wixTransactionId,
                },
                automatic_tax: {
                    enabled: true,
                },
                customer_update: {
                    shipping: 'auto',
                },
                payment_method_types: ['card', 'klarna'],
                // === KLARNA-SPECIFIC OPTIONS ===
                // payment_method_options: {
                //     klarna: {
                //         capture_method: 'automatic', // or 'manual'
                //         setup_future_usage: 'none', // or 'off_session' if recurring
                //     },
                // },
            });

            await logToCMS('getStripeCheckout', 'SUCCESS', 'Created Stripe checkout session', {

                redirectUrl: session.url,
                wixTransactionId,
                lineItems,
            });

            return session;
        } catch (error) {
            await logToCMS('getStripeCheckout', 'ERROR', 'Failed to create Stripe checkout session', {
                error: error.message,
                stack: error.stack,
                apiKey: apiKey ? '****' + apiKey.slice(-4) : null,
                lineItems,
                wixTransactionId,
            });
            throw new Error('Failed to create Stripe checkout session');
        }
    }
);

async function createStripePrice(apiKey, productName, unitAmount, currency = 'GBP') {
    await logToCMS('createStripePrice', 'INFO', 'Received createStripePrice request', {
        apiKey: apiKey ? '****' + apiKey.slice(-4) : null,
        productName,
        unitAmount,
        currency,
    });

    try {
        if (!apiKey || typeof apiKey !== 'string') {
            const errorMsg = 'Invalid or missing API key';
            await logToCMS('createStripePrice', 'ERROR', errorMsg, { apiKey: apiKey ? '****' + apiKey.slice(-4) : null });
            throw new Error(errorMsg);
        }
        if (!productName || typeof productName !== 'string') {
            const errorMsg = 'Invalid or missing productName';
            await logToCMS('createStripePrice', 'ERROR', errorMsg, { productName });
            throw new Error(errorMsg);
        }
        if (!unitAmount || isNaN(unitAmount) || unitAmount <= 0) {
            const errorMsg = 'Invalid or missing unitAmount';
            await logToCMS('createStripePrice', 'ERROR', errorMsg, { unitAmount });
            throw new Error(errorMsg);
        }
        const supportedCurrencies = ['usd', 'eur', 'gbp' /* add more as needed */ ];
        if (!supportedCurrencies.includes(currency.toLowerCase())) {
            const errorMsg = 'Unsupported currency';
            await logToCMS('createStripePrice', 'ERROR', errorMsg, { currency });
            throw new Error(errorMsg);
        }

        const stripe = new Stripe(apiKey);

        const price = await stripe.prices.create({
            currency: currency.toLowerCase(),
            unit_amount: unitAmount,
            product_data: {
                name: productName,
            },
            tax_behavior: 'exclusive', // Adjust based on your tax requirements
        });

        await logToCMS('createStripePrice', 'SUCCESS', 'Created Stripe price', {
            priceId: price.id,
            productName,
            unitAmount,
            currency,
        });

        return price.id;
    } catch (error) {
        await logToCMS('createStripePrice', 'ERROR', 'Failed to create Stripe price', {
            error: error.message,
            stack: error.stack,
            apiKey: apiKey ? '****' + apiKey.slice(-4) : null,
            productName,
            unitAmount,
            currency,
        });
        throw new Error('Failed to create Stripe price');
    }
}

//https://docs.stripe.com/payments/checkout/taxes

