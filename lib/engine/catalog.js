// Every check the scanner runs. `perElement: true` means each affected element becomes its own
// finding; otherwise all affected elements are listed under one finding for that check.
// `verify: true` marks checks that can flag intentional design, so a human (or the Claude review
// step) should look at the screenshot before the finding is sent to a client.
module.exports = {
  'viewport-missing': {
    severity: 'high', group: 'Layout',
    title: 'Page is not set up for mobile screens',
    why: 'The page has no mobile viewport setting, so phones show a zoomed-out desktop layout with tiny text.',
    fix: 'Add the standard viewport meta tag (width=device-width, initial-scale=1) to the page head. Webflow adds it by default, so check for custom code that removes or overrides it.'
  },
  'h-overflow': {
    severity: 'high', group: 'Layout', perElement: true,
    title: 'Page scrolls sideways',
    why: 'Visitors can swipe the page left and right and see blank space. It makes the site feel broken, most often on phones.',
    fix: 'The element listed above is wider than the screen at these sizes. Give it a max width of 100%, or remove its fixed width, negative margin or off-screen position at that breakpoint.'
  },
  'h-overflow-masked': {
    severity: 'low', group: 'Layout', perElement: true, verify: true,
    title: 'Content wider than the screen is being hidden',
    why: 'Something sticks out past the screen edge and is hidden by an overflow setting on the body. Part of it may be cut off, and hiding overflow on the body can break sticky elements.',
    fix: 'Check whether the listed element is meant to be cut off. If not, fix its width at that breakpoint instead of hiding the overflow.'
  },
  'text-overlap': {
    severity: 'medium', group: 'Layout', perElement: true, verify: true,
    title: 'Text overlapping other text',
    why: 'Two pieces of text sit on top of each other, so one or both are hard to read.',
    fix: 'Check the spacing, negative margins, fixed heights and absolute positioning on these elements at the listed screen sizes.'
  },
  'text-overflow': {
    severity: 'medium', group: 'Layout', perElement: true,
    title: 'Text spilling outside its box',
    why: 'The text is wider than the box that holds it, so it runs over the edge or into nearby content.',
    fix: 'Reduce the font size at this breakpoint, allow the text to wrap, or remove the fixed width on the box.'
  },
  'text-clipped': {
    severity: 'low', group: 'Layout', perElement: true, verify: true,
    title: 'Text is cut off',
    why: 'Part of the text is hidden because its box is too small and hides the overflow.',
    fix: 'Let the box grow with its content, allow the text to wrap, or shorten the text at this breakpoint.'
  },
  'img-broken': {
    severity: 'high', group: 'Images', perElement: true,
    title: 'Image does not load',
    why: 'Visitors see an empty space or a broken-image icon.',
    fix: 'Re-upload the image or correct its link.'
  },
  'img-stretched': {
    severity: 'medium', group: 'Images', perElement: true,
    title: 'Image is stretched out of shape',
    why: 'The image is shown at a different shape from the original file, so people and logos look squashed or stretched.',
    fix: 'Set the image Fit to Cover (or Contain) in the Style panel, or set either the width or the height to Auto.'
  },
  'img-blurry': {
    severity: 'low', group: 'Images',
    title: 'Images shown larger than their file size allows',
    why: 'The image file is smaller than the space it fills, so it can look soft or pixelated.',
    fix: 'Upload a larger version of the image.'
  },
  'img-heavy': {
    severity: 'medium', group: 'Performance',
    title: 'Very large image files',
    why: 'Each of these images is over 500 KB. Large images are the most common reason a page loads slowly on phones.',
    fix: 'Compress the images or convert them to WebP or AVIF, and upload them at the size they are shown.'
  },
  'img-alt-missing': {
    severity: 'medium', group: 'Accessibility and SEO',
    title: 'Images with no alt text attribute',
    why: 'Screen readers cannot describe these images, and search engines get no information about them.',
    fix: 'Add a short description to each image in its settings, or mark it as decorative.'
  },
  'img-alt-empty': {
    severity: 'low', group: 'Accessibility and SEO', verify: true,
    title: 'Large images with empty alt text',
    why: 'Empty alt text is correct for decoration only. These images are large, so they probably carry meaning and should be described.',
    fix: 'Add a short description to each image that shows real content. Leave it empty only for decoration.'
  },
  'resource-failed': {
    severity: 'medium', group: 'Technical',
    title: 'Files that fail to load',
    why: 'A script, stylesheet or font returned an error, so part of the page may not look or work as intended.',
    fix: 'Remove the reference or correct the file link.'
  },
  'js-error': {
    severity: 'medium', group: 'Technical',
    title: 'JavaScript errors on the page',
    why: 'A script crashed while the page loaded. Sliders, animations, forms or tracking that depend on it may not work.',
    fix: 'Check the custom code and third-party embeds named in the error message.'
  },
  'console-error': {
    severity: 'low', group: 'Technical', verify: true,
    title: 'Errors logged in the browser console',
    why: 'The browser reported errors. Some come from third-party tools and are harmless, but they can point to a broken feature.',
    fix: 'Review each message and fix or remove the script that causes it.'
  },
  'link-broken-internal': {
    severity: 'high', group: 'Links',
    title: 'Broken links to pages on this site',
    why: 'Visitors who click these links land on an error page.',
    fix: 'Point each link to the correct page, or add a 301 redirect for the old address.'
  },
  'link-broken-external': {
    severity: 'medium', group: 'Links',
    title: 'Broken links to other websites',
    why: 'These links lead to pages that no longer exist.',
    fix: 'Update or remove each link.'
  },
  'link-placeholder': {
    severity: 'low', group: 'Links', verify: true,
    title: 'Links that go nowhere',
    why: 'These links have "#" or nothing as their address, so clicking them does nothing. They are often left over from a template.',
    fix: 'Give each link a real destination or remove it.'
  },
  'tap-small': {
    severity: 'low', group: 'Mobile usability',
    title: 'Tap targets too small on mobile',
    why: 'These buttons or links are smaller than 24 by 24 pixels on phones, so they are hard to tap accurately.',
    fix: 'Add padding or a minimum size so each one is at least 24 by 24 pixels (44 by 44 is more comfortable).'
  },
  'text-small': {
    severity: 'low', group: 'Mobile usability',
    title: 'Very small text on mobile',
    why: 'This text is under 12 pixels on phones, which many people cannot read without zooming.',
    fix: 'Raise the font size to at least 12 pixels on mobile breakpoints (16 pixels for body text).'
  },
  'title-missing': {
    severity: 'medium', group: 'Accessibility and SEO',
    title: 'Page has no title',
    why: 'The title is what shows in the browser tab and as the headline in Google results.',
    fix: 'Add a title in the page SEO settings.'
  },
  'meta-description-missing': {
    severity: 'medium', group: 'Accessibility and SEO',
    title: 'Page has no meta description',
    why: 'Search engines show this text under the page title. Without it they pick random text from the page.',
    fix: 'Add a meta description in the page SEO settings.'
  },
  'h1-missing': {
    severity: 'low', group: 'Accessibility and SEO',
    title: 'Page has no main heading (H1)',
    why: 'Search engines and screen readers use the H1 to understand what the page is about.',
    fix: 'Set the main headline of the page to H1.'
  },
  'h1-multiple': {
    severity: 'low', group: 'Accessibility and SEO',
    title: 'Page has more than one main heading (H1)',
    why: 'Several H1 headings make the page structure less clear to search engines and screen readers.',
    fix: 'Keep one H1 and change the others to H2 or lower.'
  },
  'lang-missing': {
    severity: 'low', group: 'Accessibility and SEO',
    title: 'Page language is not set',
    why: 'Screen readers and translation tools use the language setting to read the page correctly.',
    fix: 'Set the language code in the site settings.'
  },
  'og-image-missing': {
    severity: 'low', group: 'Accessibility and SEO',
    title: 'No social sharing image',
    why: 'When the page is shared on social media or in chat apps, no preview image appears.',
    fix: 'Add an Open Graph image in the page settings.'
  },
  'favicon-missing': {
    severity: 'low', group: 'Accessibility and SEO',
    title: 'No favicon',
    why: 'The browser tab shows a blank or default icon instead of the brand.',
    fix: 'Upload a favicon in the site settings.'
  },
  'noindex': {
    severity: 'medium', group: 'Accessibility and SEO', verify: true,
    title: 'Page is hidden from search engines',
    why: 'The page tells search engines not to list it. That is right for staging or private pages and a serious problem for a live page.',
    fix: 'If this page should appear in Google, remove the noindex setting.'
  },
  'input-unlabeled': {
    severity: 'low', group: 'Accessibility and SEO',
    title: 'Form fields with no label',
    why: 'Screen readers cannot tell users what to type in these fields. A placeholder alone does not count as a label.',
    fix: 'Add a label to each field, or an aria-label if the label must stay hidden.'
  },
  'lcp-poor': {
    severity: 'medium', group: 'Performance', verify: true,
    title: 'Main content is slow to appear',
    why: 'The largest element on screen took more than 4 seconds to show, which Google rates as poor. This was measured from one computer, so treat it as a guide.',
    fix: 'Compress the hero image or video, and reduce heavy scripts that load before it.'
  },
  'lcp-slow': {
    severity: 'low', group: 'Performance', verify: true,
    title: 'Main content could appear faster',
    why: 'The largest element on screen took more than 2.5 seconds to show, which Google rates as needing improvement. This was measured from one computer, so treat it as a guide.',
    fix: 'Compress the hero image or video, and reduce heavy scripts that load before it.'
  },
  'page-heavy': {
    severity: 'low', group: 'Performance',
    title: 'Page is very large to download',
    why: 'The page downloads more than 5 MB on desktop, which is slow and costly on mobile data.',
    fix: 'Compress images and video, and remove scripts and fonts that are not used.'
  },
  'webflow-badge': {
    severity: 'low', group: 'Technical', verify: true,
    title: '"Made in Webflow" badge is showing',
    why: 'The Webflow badge appears on the live site, which can look unfinished on a business website.',
    fix: 'Turn off the badge in the site settings (this needs a paid site plan).'
  },
  'menu-no-open': {
    severity: 'high', group: 'Mobile usability', perElement: true, verify: true,
    title: 'Mobile menu does not open',
    why: 'Tapping the menu button on a phone did nothing, so mobile visitors cannot reach the other pages.',
    fix: 'Check the Navbar element and its menu button at this breakpoint: a custom interaction, a hidden nav menu or a script error can stop it opening.'
  },
  'menu-cut-off': {
    severity: 'medium', group: 'Mobile usability', perElement: true, verify: true,
    title: 'Mobile menu links are cut off',
    why: 'The open menu is taller or wider than the screen and cannot be scrolled, so some links cannot be reached.',
    fix: 'Give the open nav menu a max height of 100vh with overflow set to scroll, or reduce the link spacing at this breakpoint.'
  },
  'menu-no-close': {
    severity: 'medium', group: 'Mobile usability', perElement: true, verify: true,
    title: 'Mobile menu does not close',
    why: 'After opening the menu, tapping the button again did not close it, so visitors can get stuck with the menu covering the page.',
    fix: 'Check the menu button interaction and any custom code that changes the menu state.'
  }
};
