const assert = require('assert');
const { validateStoryDiscoveryCompatibility } = require('../server/services/storyDiscoveryCompatibility');

const googleLike = [{
  url: 'https://www.google.com/',
  finalUrl: 'https://www.google.com/',
  pageTitle: 'Google',
  elements: [
    { tag: 'textarea', name: 'q', selector: '[name="q"]', label: 'Search' },
    { tag: 'input', type: 'submit', name: 'btnK', selector: '[name="btnK"]', label: 'Google Search' },
  ],
  messages: [],
}];

const feedbackStory = 'As a customer, I should be able to log in with valid credentials and submit feedback. Username and password are required. The feedback form must validate required fields, email format, age boundaries, website URL format and show a confirmation after successful submission.';
const mismatch = validateStoryDiscoveryCompatibility(feedbackStory, googleLike);
assert.strictEqual(mismatch.compatible, false, 'feedback/login story must not be mapped onto a Google-like search page');
assert.ok(mismatch.missingConcepts.includes('login/authentication'));
assert.ok(mismatch.missingConcepts.includes('feedback form'));

const searchStory = 'As a visitor, I should be able to search using the search field and submit a query.';
const compatible = validateStoryDiscoveryCompatibility(searchStory, googleLike);
assert.strictEqual(compatible.compatible, true, 'search story should remain compatible with search discovery evidence');

// "website" that only means the site itself must not be read as a website/URL input field.
const loginPage = [{
  url: 'http://localhost:4000/', finalUrl: 'http://localhost:4000/', pageTitle: 'Login',
  elements: [
    { tag: 'input', type: 'text', id: 'username', label: 'Username' },
    { tag: 'input', type: 'password', id: 'password', label: 'Password' },
    { tag: 'button', type: 'submit', text: 'Log in' },
  ],
  messages: [],
}];
const siteWord = validateStoryDiscoveryCompatibility('As a user I can log in to the website. Valid username and password signs the user in.', loginPage);
assert.strictEqual(siteWord.compatible, true, '"log in to the website" must not ask for a website field');
assert.ok(!siteWord.requestedConcepts.includes('website/URL field'));
for (const s of ['Website must be a valid URL', 'Enter a valid website', 'The website field is optional', 'website URL format', 'Invalid URL shows an error']) {
  assert.ok(validateStoryDiscoveryCompatibility(s, loginPage).requestedConcepts.includes('website/URL field'), s);
}
for (const s of ['Open the website home page', 'The URL changes to /account', 'Customers visit our website']) {
  assert.ok(!validateStoryDiscoveryCompatibility(s, loginPage).requestedConcepts.includes('website/URL field'), s);
}

console.log('story-discovery-compatibility-smoke: PASS');
