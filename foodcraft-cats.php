<?php
/**
 * FoodCraft's category trees: what a recipe is MADE OF (the Food tree, started from the USDA food groups) and what KIND
 * of dish it is (the Dish tree). Every branch has a permanent number (its P#/S#), its own match words and an importance,
 * and the owner edits all of it in the app (Manage › Category tree): nothing about categories is written in the code.
 *   fc_cat         the branches. Numbers: the USDA group code for the Food roots (1300 Beef products, 1301 Steak…),
 *                  5000+ for the Dish tree, 10000+ for anything added by hand.
 *   fc_cat_word    the match words, one row each: (tree, word) → branch. A word belongs to one branch per tree (the key
 *                  makes sure of it), so "chicken broth" can never be on two branches at once.
 *   fc_recipe_cat  which branches a recipe belongs to: one P (primary) per tree and any number of S (secondary), each
 *                  marked auto or hand (hand ones are never changed by the sorter). Filled in step 2.
 * The raw food facts (nutrition) will hang off the same Food branches, so categories and nutrition share one list of foods.
 */
if (basename(__FILE__) === basename($_SERVER['SCRIPT_FILENAME'] ?? '') && PHP_SAPI !== 'cli') { http_response_code(404); exit; }

function fcc_tables(PDO $pdo): void {
    static $done = false; if ($done) return; $done = true;
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_cat (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        tree ENUM('food','dish') NOT NULL,
        parent_id INT UNSIGNED NULL,
        name VARCHAR(80) NOT NULL,
        weight TINYINT UNSIGNED NOT NULL DEFAULT 40,
        scope ENUM('both','title','ingredients') NOT NULL DEFAULT 'both',
        sorts TINYINT NOT NULL DEFAULT 1,
        active TINYINT NOT NULL DEFAULT 1,
        sort_order INT NOT NULL DEFAULT 0,
        usda_code VARCHAR(8) NULL,
        note VARCHAR(255) NULL,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        KEY cat_parent (parent_id, sort_order)
    ) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_recipe_cat (
        recipe_id BIGINT UNSIGNED NOT NULL,
        cat_id INT UNSIGNED NOT NULL,
        role ENUM('P','S') NOT NULL DEFAULT 'S',
        how ENUM('auto','hand','ai') NOT NULL DEFAULT 'auto',
        score SMALLINT UNSIGNED NOT NULL DEFAULT 0,
        PRIMARY KEY (recipe_id, cat_id),
        KEY rc_cat (cat_id, role, recipe_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_cat_word (
        tree ENUM('food','dish') NOT NULL,
        word VARCHAR(120) NOT NULL,
        cat_id INT UNSIGNED NOT NULL,
        PRIMARY KEY (tree, word),
        KEY cw_cat (cat_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    // every Food branch found in a recipe's ingredients, big or small: what diet exclusions check ("nothing under 1000 Pork")
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_recipe_food (
        recipe_id BIGINT UNSIGNED NOT NULL,
        cat_id INT UNSIGNED NOT NULL,
        PRIMARY KEY (recipe_id, cat_id),
        KEY rf_cat (cat_id, recipe_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    // how many recipes each branch has (P, S, any food link; all and public): menus read this, never count millions
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_cat_count (
        cat_id INT UNSIGNED NOT NULL PRIMARY KEY,
        n_p INT UNSIGNED NOT NULL DEFAULT 0, n_s INT UNSIGNED NOT NULL DEFAULT 0, n_food INT UNSIGNED NOT NULL DEFAULT 0,
        n_p_public INT UNSIGNED NOT NULL DEFAULT 0, updated DATETIME NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    // recipes the word rules were not sure about (no Food P, or a weak one): for a look by the local AI (Ollama / llama.cpp) or by hand
    $pdo->exec("CREATE TABLE IF NOT EXISTS fc_recipe_unsure (
        recipe_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        why ENUM('no_food','weak_food','no_dish') NOT NULL,
        best_score SMALLINT UNSIGNED NOT NULL DEFAULT 0,
        KEY ru_why (why, recipe_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    if (stripos((string)$pdo->query("SHOW COLUMNS FROM fc_recipe_cat LIKE 'how'")->fetch(PDO::FETCH_ASSOC)['Type'] ?? '', "'ai'") === false)
        $pdo->exec("ALTER TABLE fc_recipe_cat MODIFY how ENUM('auto','hand','ai') NOT NULL DEFAULT 'auto'");
    // the first version kept the words as a comma list on fc_cat: move them into fc_cat_word once
    if ($pdo->query("SHOW COLUMNS FROM fc_cat LIKE 'words'")->fetch()) {
        $ins = $pdo->prepare('INSERT IGNORE INTO fc_cat_word (tree, word, cat_id) VALUES (?, ?, ?)');
        foreach ($pdo->query('SELECT id, tree, words FROM fc_cat ORDER BY tree, sort_order, id')->fetchAll() as $r) foreach (fcc_words((string)$r['words']) as $w) $ins->execute([$r['tree'], $w, $r['id']]);
        $pdo->exec('ALTER TABLE fc_cat DROP COLUMN words');
    }
    if (!(int)$pdo->query('SELECT COUNT(*) FROM fc_cat')->fetchColumn()) fcc_seed($pdo);
}

/**
 * NUMBERS NEVER MOVE: a branch's number is worked out from its place here, so new branches only go at the END of their
 * group's list (and the same row goes into servers already planted). Never insert in the middle or reorder.
 * The starting trees. Food roots are the USDA SR food groups (code = number); a child is [name, words, weight, sorts?].
 * weight: how much it says about a recipe (meats 90 … salt 0). sorts 0 = only there for nutrition and to "use up"
 * words (chicken BROTH is a broth, so the recipe is not filed under Chicken).
 */
function fcc_seed_data(): array {
    $food = [
        ['0100', 'Dairy and egg products', 20, [
            ['Milk', 'milk, whole milk, skim milk, low-fat milk, 2% milk, buttermilk, evaporated milk, condensed milk, sweetened condensed milk, powdered milk, dry milk', 5, 0],
            ['Cream', 'cream, heavy cream, whipping cream, heavy whipping cream, half-and-half, half and half, sour cream, creme fraiche', 5, 0],
            ['Butter', 'butter, unsalted butter, salted butter, ghee', 0, 0],
            ['Cheese', 'cheese, shredded cheese, grated cheese', 40, 1, [
                ['Cheddar', 'cheddar, cheddar cheese, sharp cheddar', 40],
                ['Mozzarella', 'mozzarella, mozzarella cheese', 40],
                ['Parmesan', 'parmesan, parmesan cheese, parmigiano, parmigiano-reggiano, romano, pecorino', 20],
                ['Cream cheese', 'cream cheese, neufchatel, mascarpone', 35],
                ['Cottage cheese and ricotta', 'cottage cheese, ricotta, ricotta cheese', 40],
                ['Feta and goat cheese', 'feta, feta cheese, goat cheese, chevre', 40],
                ['Swiss and other cheeses', 'swiss cheese, swiss, gruyere, monterey jack, pepper jack, provolone, colby, american cheese, velveeta, processed cheese, blue cheese, gorgonzola, brie, havarti, gouda, muenster', 40],
            ]],
            ['Ice cream', 'ice cream, vanilla ice cream, sherbet, frozen yogurt', 20],
            ['Yogurt', 'yogurt, yoghurt, greek yogurt, plain yogurt, vanilla yogurt', 20],
            ['Eggs', 'egg, eggs, egg whites, egg white, egg yolks, egg yolk, hard-boiled eggs, hard boiled eggs, egg substitute', 15],
        ]],
        ['0200', 'Spices and herbs', 0, [
            ['Herbs', 'basil, parsley, cilantro, coriander, oregano, thyme, rosemary, dill, mint, sage, tarragon, chives, bay leaf, bay leaves, marjoram, italian seasoning, herbes de provence', 0, 0],
            ['Spices', 'cinnamon, nutmeg, cumin, paprika, smoked paprika, chili powder, curry powder, ginger, ground ginger, turmeric, cloves, allspice, cayenne, cayenne pepper, black pepper, pepper, white pepper, red pepper flakes, crushed red pepper, garlic powder, garlic salt, onion powder, onion salt, cardamom, mustard seed, celery seed, fennel seed, garam masala, five-spice, seasoning salt, seasoned salt, poultry seasoning, cajun seasoning, taco seasoning', 0, 0],
            ['Salt', 'salt, kosher salt, sea salt, table salt', 0, 0],
            ['Extracts', 'vanilla, vanilla extract, almond extract, lemon extract, peppermint extract, vanilla bean', 0, 0],
        ]],
        ['0400', 'Fats and oils', 0, [
            ['Oils', 'oil, salad oil, olive oil, extra virgin olive oil, vegetable oil, canola oil, coconut oil, sesame oil, peanut oil, corn oil, cooking spray, nonstick cooking spray', 0, 0],
            ['Shortening, lard and margarine', 'shortening, crisco, lard, margarine, oleo', 0, 0],
            ['Mayonnaise and dressings', 'mayonnaise, mayo, miracle whip, salad dressing, ranch dressing, italian dressing, vinaigrette', 5, 0],
        ]],
        ['0500', 'Poultry products', 90, [
            ['Chicken', 'chicken, chickens, chicken livers, chicken liver, chicken gizzards', 90, 1, [
                ['Chicken breast', 'chicken breast, chicken breasts, boneless chicken breast, boneless skinless chicken breasts, chicken breast halves, chicken tenders, chicken tenderloins', 90],
                ['Chicken thighs', 'chicken thighs, chicken thigh, boneless chicken thighs', 90],
                ['Chicken wings', 'chicken wings, chicken wing, wings, wingettes', 90],
                ['Chicken legs and drumsticks', 'drumsticks, chicken legs, chicken drumsticks, leg quarters', 90],
                ['Whole chicken', 'whole chicken, roasting chicken, broiler, fryer, broiler-fryer, chicken pieces, cut-up chicken', 90],
                ['Ground chicken', 'ground chicken', 90],
                ['Cooked chicken', 'cooked chicken, shredded chicken, diced chicken, rotisserie chicken, chicken meat, cubed chicken, canned chicken', 90],
            ]],
            ['Turkey', 'turkey', 90, 1, [
                ['Turkey breast', 'turkey breast, turkey cutlets, turkey tenderloin', 90],
                ['Ground turkey', 'ground turkey', 90],
                ['Whole turkey', 'whole turkey, turkey legs, turkey thighs', 90],
                ['Cooked turkey', 'cooked turkey, leftover turkey, smoked turkey, diced turkey', 90],
            ]],
            ['Duck and goose', 'duck, duck breast, duckling, goose', 90],
            ['Cornish hen', 'cornish hen, cornish hens, game hen, game hens, cornish game hens', 90],
            ['Quail and pheasant', 'quail, pheasant, partridge, grouse', 90],
        ]],
        ['0600', 'Soups, sauces and gravies', 0, [
            ['Broth and stock', 'broth, stock, chicken broth, chicken stock, beef broth, beef stock, vegetable broth, vegetable stock, bouillon, chicken bouillon, beef bouillon, bouillon cube, bouillon cubes, consomme, fish stock, bone broth', 0, 0],
            ['Canned soups', 'cream of chicken soup, cream of mushroom soup, cream of celery soup, cream of potato soup, tomato soup, condensed soup, cheddar cheese soup, onion soup mix, french onion soup', 5, 0],
            ['Sauces', 'tomato sauce, marinara, marinara sauce, spaghetti sauce, pizza sauce, soy sauce, worcestershire, worcestershire sauce, hot sauce, tabasco, sriracha, barbecue sauce, bbq sauce, teriyaki sauce, hoisin sauce, oyster sauce, fish sauce, enchilada sauce, alfredo sauce, salsa, picante sauce, pesto, chili sauce, sweet and sour sauce', 10, 0],
            ['Ketchup and mustard', 'ketchup, catsup, mustard, dijon mustard, dijon, yellow mustard, prepared mustard, horseradish', 0, 0],
            ['Vinegar', 'vinegar, white vinegar, cider vinegar, apple cider vinegar, balsamic vinegar, red wine vinegar, rice vinegar, wine vinegar', 0, 0],
            ['Gravy', 'gravy, gravy mix, brown gravy', 5, 0],
        ]],
        ['0700', 'Sausages and luncheon meats', 80, [
            ['Sausage', 'sausage, sausages, italian sausage, pork sausage, breakfast sausage, sausage links, chorizo, kielbasa, polish sausage, smoked sausage, bratwurst, andouille, turkey sausage', 80],
            ['Hot dogs', 'hot dogs, hot dog, frankfurters, franks, wieners, cocktail sausages, little smokies', 80],
            ['Deli meats', 'salami, pepperoni, bologna, pastrami, deli ham, sliced ham, deli turkey, sliced turkey, prosciutto, luncheon meat, spam, capicola, mortadella, chipped beef, dried beef', 70],
        ]],
        ['0800', 'Breakfast cereals', 20, [
            ['Oats', 'oats, rolled oats, old-fashioned oats, quick oats, quick-cooking oats, oatmeal, steel-cut oats, oat bran', 30],
            ['Cold cereals', 'cereal, corn flakes, cornflakes, rice krispies, crisp rice cereal, cheerios, bran flakes, chex, granola, all-bran, special k, frosted flakes, bran, bran cereal, wheat bran, raisin bran, bran flakes, shredded wheat, grape-nuts', 20],
        ]],
        ['0900', 'Fruits and fruit juices', 40, [
            ['Apples', 'apple, apples, granny smith, applesauce, apple sauce, dried apples', 50],
            ['Bananas', 'banana, bananas', 50],
            ['Berries', 'berries, mixed berries', 50, 1, [
                ['Strawberries', 'strawberry, strawberries', 50],
                ['Blueberries', 'blueberry, blueberries', 50],
                ['Raspberries', 'raspberry, raspberries', 50],
                ['Blackberries', 'blackberry, blackberries, boysenberries, marionberries', 50],
                ['Cranberries', 'cranberry, cranberries, dried cranberries, craisins, cranberry sauce', 50],
            ]],
            ['Citrus', 'citrus', 20, 1, [
                ['Lemons and limes', 'lemon, lemons, lime, limes, lemon juice, lime juice, lemon zest, lime zest, lemon peel, lemon rind', 10],
                ['Oranges', 'orange, oranges, mandarin, mandarin oranges, clementines, tangerines, orange zest, orange peel', 40],
                ['Grapefruit', 'grapefruit', 40],
            ]],
            ['Stone fruit', 'stone fruit', 50, 1, [
                ['Peaches and nectarines', 'peach, peaches, nectarine, nectarines', 50],
                ['Cherries', 'cherry, cherries, maraschino cherries, cherry pie filling', 50],
                ['Plums and prunes', 'plum, plums, prunes', 50],
                ['Apricots', 'apricot, apricots, dried apricots', 50],
            ]],
            ['Tropical fruit', 'tropical fruit', 50, 1, [
                ['Pineapple', 'pineapple, crushed pineapple, pineapple chunks, pineapple tidbits', 50],
                ['Mango and papaya', 'mango, mangoes, mangos, papaya', 50],
                ['Coconut', 'coconut, shredded coconut, flaked coconut, coconut milk, coconut cream', 40],
                ['Kiwi', 'kiwi, kiwifruit', 50],
            ]],
            ['Grapes and raisins', 'grapes, grape, raisins, golden raisins, currants', 30],
            ['Pears', 'pear, pears', 50],
            ['Melons', 'melon, watermelon, cantaloupe, honeydew', 50],
            ['Dates and figs', 'dates, date, figs, fig', 40],
            ['Avocado', 'avocado, avocados', 50],
            ['Olives', 'olives, olive, black olives, kalamata olives, green olives', 15],
            ['Fruit juices', 'orange juice, apple juice, pineapple juice, cranberry juice, grape juice, fruit juice, lemonade', 10, 0],
            ['Persimmons and other fruit', 'persimmon, persimmons, persimmon pulp, pomegranate, guava, passion fruit, star fruit, lychee, quince, gooseberries, elderberries', 45],
        ]],
        ['1000', 'Pork products', 90, [
            ['Pork chops', 'pork chops, pork chop, boneless pork chops', 90],
            ['Pork tenderloin and loin', 'pork tenderloin, pork loin, pork loin roast', 90],
            ['Pork shoulder', 'pork shoulder, pork butt, boston butt, picnic shoulder, pulled pork', 90],
            ['Pork ribs', 'spareribs, spare ribs, baby back ribs, pork ribs, country-style ribs, country style ribs', 90],
            ['Ground pork', 'ground pork', 90],
            ['Ham', 'ham, cooked ham, ham hock, ham hocks, ham bone, diced ham, ham steak', 80],
            ['Bacon', 'bacon, bacon bits, pancetta, salt pork, fatback, bacon slices, turkey bacon', 60],
            ['Pork (other)', 'pork, pork roast, pork cubes, pork steaks', 90],
        ]],
        ['1100', 'Vegetables and vegetable products', 40, [
            ['Onions and leeks', 'onion, onions, yellow onion, red onion, white onion, sweet onion, green onions, green onion, scallions, scallion, shallots, shallot, leeks, leek', 5, 0],
            ['Garlic', 'garlic, garlic cloves, minced garlic', 0, 0],
            ['Tomatoes', 'tomato, tomatoes, cherry tomatoes, grape tomatoes, roma tomatoes, diced tomatoes, crushed tomatoes, stewed tomatoes, tomato paste, sun-dried tomatoes, rotel', 30],
            ['Peppers', 'bell pepper, bell peppers, green pepper, green peppers, red pepper, red bell pepper, yellow pepper, jalapeno, jalapenos, jalapeno peppers, chili peppers, chile peppers, green chiles, green chilies, poblano, serrano, habanero, pimento, pimientos, roasted red peppers', 25],
            ['Potatoes', 'potato, potatoes, russet potatoes, red potatoes, yukon gold, new potatoes, baking potatoes, hash browns, hash brown potatoes, tater tots, instant mashed potatoes, potato flakes', 50],
            ['Sweet potatoes', 'sweet potato, sweet potatoes, yams, yam', 50],
            ['Carrots', 'carrot, carrots, baby carrots', 25],
            ['Celery', 'celery, celery ribs, celery stalks', 5, 0],
            ['Mushrooms', 'mushroom, mushrooms, shiitake, portobello, cremini, button mushrooms', 40],
            ['Leafy greens', 'greens, salad greens, mixed greens', 40, 1, [
                ['Spinach', 'spinach, baby spinach, frozen spinach', 45],
                ['Kale', 'kale', 45],
                ['Lettuce', 'lettuce, romaine, iceberg lettuce, arugula, endive, radicchio, watercress', 30],
                ['Collards and chard', 'collard greens, collards, swiss chard, chard, mustard greens, turnip greens', 45],
            ]],
            ['Cabbage family', 'cruciferous', 45, 1, [
                ['Broccoli', 'broccoli, broccoli florets', 45],
                ['Cauliflower', 'cauliflower', 45],
                ['Cabbage', 'cabbage, red cabbage, napa cabbage, bok choy, sauerkraut, coleslaw mix', 45],
                ['Brussels sprouts', 'brussels sprouts, brussel sprouts', 45],
            ]],
            ['Squash', 'squash', 45, 1, [
                ['Zucchini', 'zucchini, courgette', 45],
                ['Summer squash', 'yellow squash, summer squash', 45],
                ['Winter squash', 'butternut squash, acorn squash, spaghetti squash, winter squash, hubbard squash', 45],
                ['Pumpkin', 'pumpkin, pumpkin puree, canned pumpkin, solid pack pumpkin', 50],
            ]],
            ['Corn', 'corn, sweet corn, corn kernels, whole kernel corn, cream-style corn, creamed corn, corn on the cob, hominy', 40],
            ['Green beans and peas', 'green and podded', 40, 1, [
                ['Green beans', 'green beans, string beans, french-style green beans, wax beans', 40],
                ['Peas', 'peas, green peas, frozen peas, snow peas, sugar snap peas, snap peas', 30],
            ]],
            ['Asparagus', 'asparagus', 45],
            ['Eggplant', 'eggplant, eggplants, aubergine', 45],
            ['Cucumbers and pickles', 'cucumber, cucumbers, pickles, pickle, dill pickles, sweet pickles, pickle relish, relish, gherkins', 15],
            ['Root vegetables', 'root vegetables', 40, 1, [
                ['Beets', 'beets, beet, beetroot', 45],
                ['Turnips and parsnips', 'turnips, turnip, parsnips, parsnip, rutabaga', 45],
                ['Radishes', 'radishes, radish, daikon', 25],
            ]],
            ['Okra', 'okra', 45],
            ['Artichokes', 'artichoke, artichokes, artichoke hearts', 45],
            ['Water chestnuts and sprouts', 'water chestnuts, bean sprouts, bamboo shoots', 15],
            ['Rhubarb', 'rhubarb', 50],
            ['Mixed vegetables', 'mixed vegetables, frozen mixed vegetables, vegetables, stir-fry vegetables', 20],
        ]],
        ['1200', 'Nut and seed products', 30, [
            ['Almonds', 'almonds, almond, sliced almonds, slivered almonds, almond flour, almond butter', 35],
            ['Pecans', 'pecans, pecan, pecan halves', 35],
            ['Walnuts', 'walnuts, walnut, black walnuts', 30],
            ['Peanuts and peanut butter', 'peanuts, peanut, peanut butter, creamy peanut butter, chunky peanut butter', 40],
            ['Cashews', 'cashews, cashew', 35],
            ['Pistachios', 'pistachios, pistachio', 35],
            ['Hazelnuts', 'hazelnuts, hazelnut, filberts, nutella', 35],
            ['Macadamia nuts', 'macadamia nuts, macadamia', 35],
            ['Pine nuts', 'pine nuts, pignoli', 20],
            ['Seeds', 'sesame seeds, sunflower seeds, pumpkin seeds, pepitas, chia seeds, flaxseed, flax seed, ground flaxseed, poppy seeds, hemp seeds, tahini', 15],
            ['Mixed nuts', 'nuts, chopped nuts, mixed nuts', 25],
        ]],
        ['1300', 'Beef products', 90, [
            ['Steak', 'steak, steaks, sirloin, sirloin steak, ribeye, rib eye, rib-eye, t-bone, flank steak, skirt steak, round steak, cube steak, strip steak, new york strip, filet mignon, beef tenderloin, top round, flat iron steak, tri-tip', 90],
            ['Ground beef', 'ground beef, hamburger, hamburger meat, ground chuck, ground round, ground sirloin, lean ground beef, minced beef, beef mince', 90],
            ['Beef roast', 'pot roast, chuck roast, rump roast, beef roast, prime rib, eye of round, rib roast, arm roast, bottom round roast, sirloin tip roast', 90],
            ['Brisket and corned beef', 'brisket, beef brisket, corned beef', 90],
            ['Stew meat', 'stew meat, beef stew meat, stewing beef, beef cubes, cubed beef', 90],
            ['Beef ribs', 'short ribs, beef short ribs, beef ribs', 90],
            ['Beef (other)', 'beef, oxtail, beef liver, liver, tongue, beef heart', 90],
        ]],
        ['1400', 'Beverages', 10, [
            ['Coffee and tea', 'coffee, brewed coffee, strong coffee, espresso, instant coffee, coffee granules, tea, tea bags, green tea, black tea, chai', 20],
            ['Wine, beer and spirits', 'wine, red wine, white wine, dry white wine, dry red wine, beer, ale, stout, rum, dark rum, bourbon, whiskey, brandy, cognac, vodka, tequila, gin, sherry, marsala, port, liqueur, kahlua, amaretto, triple sec, grand marnier, champagne, sake, mirin, rice wine, cooking wine', 15],
            ['Soft drinks', 'cola, coke, ginger ale, soda, club soda, lemon-lime soda, sprite, 7-up, seltzer, sparkling water, tonic water', 10],
        ]],
        ['1500', 'Finfish and shellfish products', 90, [
            ['Fish', 'fish, fish fillets, white fish, whitefish', 90, 1, [
                ['Salmon', 'salmon, salmon fillets, smoked salmon, lox, canned salmon', 90],
                ['Tuna', 'tuna, tuna steaks, ahi, canned tuna', 85],
                ['Cod and white fish', 'cod, haddock, halibut, tilapia, pollock, flounder, sole, catfish, snapper, red snapper, grouper, mahi mahi, mahi-mahi, orange roughy, perch, walleye, bass, sea bass', 90],
                ['Trout', 'trout, rainbow trout', 90],
                ['Small oily fish', 'sardines, anchovies, anchovy, anchovy fillets, herring, mackerel, smelt', 40],
            ]],
            ['Shellfish', 'shellfish, seafood', 90, 1, [
                ['Shrimp', 'shrimp, shrimps, prawns, prawn, jumbo shrimp, cooked shrimp', 90],
                ['Crab', 'crab, crabmeat, crab meat, lump crab, imitation crab, surimi, crab legs', 90],
                ['Lobster', 'lobster, lobster tails, crawfish, crayfish', 90],
                ['Scallops', 'scallops, scallop, bay scallops, sea scallops', 90],
                ['Clams', 'clams, clam, minced clams, clam juice', 85],
                ['Mussels', 'mussels, mussel', 90],
                ['Oysters', 'oysters, oyster', 90],
                ['Squid and octopus', 'squid, calamari, octopus', 90],
            ]],
        ]],
        ['1600', 'Legumes and legume products', 60, [
            ['Beans', 'beans, dried beans, canned beans', 60, 1, [
                ['Black beans', 'black beans, black bean', 65],
                ['Kidney beans', 'kidney beans, red kidney beans, red beans', 65],
                ['Pinto and refried beans', 'pinto beans, refried beans', 65],
                ['White beans', 'white beans, navy beans, great northern beans, cannellini beans, cannellini', 65],
                ['Baked beans', 'baked beans, pork and beans', 65],
                ['Lima and butter beans', 'lima beans, butter beans', 60],
                ['Black-eyed peas', 'black-eyed peas, black eyed peas, cowpeas', 65],
            ]],
            ['Chickpeas', 'chickpeas, chickpea, garbanzo beans, garbanzos, hummus', 65],
            ['Lentils', 'lentils, lentil, red lentils, green lentils', 65],
            ['Split peas', 'split peas, split pea, dal, dahl', 65],
            ['Soy foods', 'tofu, firm tofu, silken tofu, tempeh, edamame, soybeans, textured vegetable protein, tvp, soy milk', 70],
        ]],
        ['1700', 'Lamb, veal and game products', 90, [
            ['Lamb', 'lamb, lamb chops, leg of lamb, lamb shoulder, ground lamb, lamb shanks, rack of lamb, mutton', 90],
            ['Veal', 'veal, veal cutlets, veal scallopini, veal shanks, osso buco, ground veal', 90],
            ['Game', 'venison, deer, elk, bison, buffalo, rabbit, wild boar, moose, antelope, goat meat, squirrel', 90],
        ]],
        ['1800', 'Baked goods', 10, [
            ['Bread products', 'bread, bread slices, white bread, french bread, italian bread, sourdough bread, whole wheat bread, rye bread, bread cubes, stale bread, english muffins, bagels, hamburger buns, hot dog buns, buns, dinner rolls, rolls, pita bread, croissants', 30, 1, [], 'ingredients'],   // bread IN a recipe; a recipe that MAKES bread is Dish › Breads
            ['Bread crumbs and croutons', 'bread crumbs, breadcrumbs, dry bread crumbs, panko, panko bread crumbs, italian bread crumbs, croutons, stuffing mix, cracker crumbs', 0, 0],
            ['Tortillas', 'tortilla, tortillas, flour tortillas, corn tortillas, taco shells, tortilla chips, tostada shells', 30],
            ['Crackers', 'crackers, graham crackers, graham cracker crumbs, graham cracker crust, saltines, saltine crackers, ritz crackers, oyster crackers, pretzels, pretzel sticks, pretzel twists', 15],
            ['Pie crust and pastry', 'pie crust, pie shell, pastry, unbaked pie shell, deep dish pie shell, puff pastry, phyllo, phyllo dough, filo, pastry shell, refrigerated pie crust', 10],
            ['Doughs and mixes', 'bisquick, baking mix, biscuit mix, cake mix, yellow cake mix, white cake mix, chocolate cake mix, brownie mix, crescent rolls, refrigerated biscuits, pizza dough, pizza crust, frozen bread dough, muffin mix, cornbread mix, egg roll wrappers, wonton wrappers, dumpling wrappers', 15],
            ['Cookies and cakes (as an ingredient)', 'vanilla wafers, oreos, oreo cookies, chocolate wafers, ladyfingers, pound cake, angel food cake, gingersnaps, shortbread cookies', 10],
            ['Leavening', 'baking powder, baking soda, bicarbonate of soda, yeast, active dry yeast, instant yeast, cream of tartar', 0, 0],
        ]],
        ['1900', 'Sweets', 5, [
            ['Sugar', 'sugar, white sugar, granulated sugar, brown sugar, light brown sugar, dark brown sugar, powdered sugar, confectioners sugar, confectioners\' sugar, icing sugar, superfine sugar, raw sugar, turbinado', 0, 0],
            ['Honey and syrups', 'honey, maple syrup, corn syrup, light corn syrup, dark corn syrup, molasses, syrup, agave, agave nectar, golden syrup', 5, 0],
            ['Chocolate', 'chocolate, chocolate chips, semisweet chocolate chips, semi-sweet chocolate, semisweet chocolate, milk chocolate, dark chocolate, bittersweet chocolate, unsweetened chocolate, baking chocolate, white chocolate, white chocolate chips, cocoa, cocoa powder, unsweetened cocoa, chocolate syrup', 50],
            ['Candy and marshmallows', 'marshmallows, mini marshmallows, marshmallow creme, marshmallow fluff, candy, m&m\'s, m&ms, caramels, caramel, toffee bits, heath bars, butterscotch chips, peanut butter chips, candy canes, peppermint candies, gumdrops, sprinkles', 30],
            ['Gelatin and pudding', 'gelatin, unflavored gelatin, jello, jell-o, flavored gelatin, pudding mix, instant pudding, vanilla pudding, chocolate pudding', 20],
            ['Jams and preserves', 'jam, jelly, preserves, marmalade, fruit spread, apple butter, pie filling', 15],
            ['Whipped topping', 'cool whip, whipped topping, frozen whipped topping, whipped cream', 10],
        ]],
        ['2000', 'Cereal grains and pasta', 40, [
            ['Flour and starch', 'flour, all-purpose flour, all purpose flour, plain flour, self-rising flour, bread flour, cake flour, whole wheat flour, wheat flour, rye flour, cornstarch, corn starch, arrowroot, tapioca, potato starch, wheat germ', 0, 0],
            ['Cornmeal and grits', 'cornmeal, yellow cornmeal, corn meal, grits, polenta, masa, masa harina', 30],
            ['Rice', 'rice, white rice, brown rice, long grain rice, long-grain rice, wild rice, jasmine rice, basmati rice, arborio rice, instant rice, minute rice, cooked rice, uncooked rice', 50],
            ['Pasta', 'pasta', 50, 1, [
                ['Spaghetti and long pasta', 'spaghetti, linguine, fettuccine, fettuccini, angel hair, angel hair pasta, capellini, vermicelli', 50],
                ['Short pasta', 'penne, macaroni, elbow macaroni, rigatoni, ziti, rotini, shells, pasta shells, bow tie pasta, farfalle, fusilli, orzo, ditalini, cavatappi, rotelle', 50],
                ['Lasagna noodles', 'lasagna noodles, lasagne noodles, lasagna sheets', 50],
                ['Egg noodles', 'egg noodles, noodles, wide egg noodles', 45],
                ['Filled pasta', 'ravioli, tortellini, gnocchi', 50],
                ['Asian noodles', 'rice noodles, ramen noodles, ramen, udon, soba, lo mein noodles, chow mein noodles, rice vermicelli, glass noodles, cellophane noodles', 50],
            ]],
            ['Other grains', 'grains, whole grains', 50, 1, [
                ['Quinoa', 'quinoa', 55],
                ['Barley', 'barley, pearl barley', 50],
                ['Couscous', 'couscous', 50],
                ['Bulgur', 'bulgur, bulgur wheat, cracked wheat', 50],
                ['Farro, millet and others', 'farro, millet, spelt, amaranth, buckwheat, kasha, wheat berries', 50],
            ]],
        ]],
    ];
    $dish = [
        ['5100', 'Main dishes', 50, [
            ['Casseroles and bakes', 'casserole, hotdish, hot dish, bake, gratin, au gratin, strata, scalloped'],
            ['Stir-fries', 'stir fry, stir-fry, stirfry, chow mein, lo mein'],
            ['Curries', 'curry, tikka masala, masala, korma, vindaloo, tikka, biryani'],
            ['Roasts', 'roast, roasted, pot roast, prime rib'],
            ['Grilled and barbecue', 'grilled, grill, bbq, barbecue, barbecued, kabobs, kebabs, kabob, kebab, skewers, smoked'],
            ['Fried', 'fried, fritters, deep fried, schnitzel, cutlets, tempura, nuggets, fingers, tenders'],
            ['Meatloaf and meatballs', 'meatloaf, meat loaf, meatballs, meat balls, salisbury steak'],
            ['Pizza', 'pizza, calzone, stromboli, flatbread pizza'],
            ['Sandwiches and burgers', 'sandwich, sandwiches, burger, burgers, hamburgers, sloppy joes, panini, sub, hoagie, melt, wrap, wraps, gyro, gyros, club, reuben, po boy, sliders'],
            ['Tacos and Mexican', 'taco, tacos, burrito, burritos, enchilada, enchiladas, quesadilla, quesadillas, fajita, fajitas, tostada, tostadas, tamale, tamales, chimichanga, chalupa, mole'],
            ['Pasta dishes', 'lasagna, lasagne, spaghetti, pasta, mac and cheese, macaroni and cheese, carbonara, alfredo, stroganoff, tetrazzini, manicotti, ravioli, baked ziti, primavera, bolognese, pad thai'],
            ['Rice dishes', 'risotto, paella, jambalaya, fried rice, pilaf, pilau, rice bowl, dirty rice'],
            ['Savory pies and quiche', 'quiche, pot pie, shepherd\'s pie, shepherds pie, cottage pie, tamale pie, meat pie, pasty, pasties'],
            ['Stuffed dishes', 'stuffed, stuffed peppers, cabbage rolls, stuffed shells'],
            ['Braises and slow cooker', 'braised, braise, slow cooker, crock pot, crockpot, pot roast, osso buco, pulled'],
        ]],
        ['5200', 'Soups, stews and chili', 50, [
            ['Soups', 'soup, soups'],
            ['Noodle soups', 'noodle soup, ramen, pho, wonton soup, udon soup'],
            ['Chowders and bisques', 'chowder, bisque, cream of, cream soup'],
            ['Stews', 'stew, stews, goulash, ragout, gumbo, etouffee, burgoo, cioppino, bouillabaisse'],
            ['Chili', 'chili, chilli, chili con carne, white chili'],
            ['Cold soups', 'gazpacho, vichyssoise, cold soup'],
        ]],
        ['5300', 'Salads', 50, [
            ['Green salads', 'salad, green salad, caesar salad, garden salad, tossed salad, wedge salad'],
            ['Pasta salads', 'pasta salad, macaroni salad, noodle salad, orzo salad'],
            ['Potato salads', 'potato salad'],
            ['Slaws', 'slaw, coleslaw, cole slaw'],
            ['Fruit salads', 'fruit salad, ambrosia, waldorf salad, apple salad, taffy apple salad, snickers salad, watergate salad, cranberry salad'],
            ['Chicken, tuna and egg salads', 'chicken salad, tuna salad, egg salad, ham salad, shrimp salad, crab salad'],
            ['Bean and grain salads', 'bean salad, three bean salad, quinoa salad, tabbouleh, rice salad, couscous salad'],
            ['Gelatin salads', 'jello salad, jell-o salad, congealed salad, gelatin salad, pretzel salad'],
        ]],
        ['5400', 'Side dishes', 40, [
            ['Potato sides', 'mashed potatoes, scalloped potatoes, baked potatoes, twice baked potatoes, potato, potatoes, fries, french fries, hash browns, home fries, potato pancakes, latkes'],
            ['Vegetable sides', 'vegetables, veggies, glazed carrots, green bean casserole, creamed spinach, succotash, ratatouille, roasted vegetables'],
            ['Rice and grain sides', 'rice, pilaf, wild rice, spanish rice, mexican rice, quinoa'],
            ['Beans', 'baked beans, refried beans, beans'],
            ['Stuffing and dressing', 'stuffing, dressing, cornbread dressing'],
        ]],
        ['5500', 'Breads', 40, [
            ['Yeast breads', 'bread, loaf, rolls, buns, sourdough, focaccia, brioche, challah, baguette, white bread, wheat bread, rye bread, pretzels'],
            ['Quick breads', 'banana bread, zucchini bread, pumpkin bread, quick bread, cornbread, corn bread, soda bread, date nut bread'],
            ['Biscuits and scones', 'biscuits, biscuit, scones, scone, shortcake'],
            ['Muffins', 'muffins, muffin'],
            ['Flatbreads', 'naan, pita, flatbread, tortillas, chapati, roti, lavash'],
            ['Sweet rolls', 'cinnamon rolls, cinnamon buns, sticky buns, sweet rolls, monkey bread, kolaches'],
        ]],
        ['5600', 'Desserts', 50, [
            ['No-bake desserts', 'no bake, no-bake, nobake, icebox cake, refrigerator cake'],
            ['Cakes', 'cake, cakes, cupcakes, cupcake, pound cake, bundt cake, bundt, torte, layer cake, sheet cake, coffee cake, jelly roll, cake roll, pumpkin roll'],
            ['Cheesecakes', 'cheesecake, cheesecakes'],
            ['Cookies', 'cookies, cookie, snickerdoodles, biscotti, macaroons, macarons, shortbread, gingerbread men, sugar cookies, thumbprints, crinkles, snaps, tassies, rugelach, tea cakes, oatmeal cookies, oatmeal raisin cookies, chocolate chip cookies, peanut butter cookies'],
            ['Bars and brownies', 'bars, bar, brownies, brownie, blondies, squares, lemon bars'],
            ['Pies and tarts', 'pie, pies, tart, tarts, tartlets, galette'],
            ['Cobblers and crisps', 'cobbler, crisp, crumble, buckle, betty, slump, grunt, dump cake'],
            ['Puddings and custards', 'pudding, custard, flan, creme brulee, mousse, panna cotta, trifle, bread pudding, rice pudding, parfait'],
            ['Frozen desserts', 'ice cream, sherbet, sorbet, gelato, popsicles, frozen yogurt, granita, semifreddo, ice box, icebox'],
            ['Candy and fudge', 'fudge, candy, candies, truffles, toffee, brittle, bark, divinity, pralines, caramels, bonbons, clusters'],
            ['Pastries and doughnuts', 'donuts, doughnuts, eclairs, cream puffs, danish, strudel, baklava, turnovers, beignets, churros, cannoli, crepes'],
            ['Frostings and fillings', 'frosting, icing, glaze, buttercream, filling, ganache'],
        ]],
        ['5700', 'Breakfast and brunch', 40, [
            ['Pancakes and waffles', 'pancakes, pancake, waffles, waffle, french toast, crepes, blintzes, dutch baby'],
            ['Egg dishes', 'omelet, omelette, frittata, scrambled eggs, eggs benedict, shakshuka, huevos rancheros, deviled eggs, egg bake'],
            ['Breakfast casseroles', 'breakfast casserole, breakfast bake, breakfast strata, brunch casserole'],
            ['Cereal and oats', 'granola, oatmeal, porridge, overnight oats, muesli'],
            ['Breakfast sandwiches and burritos', 'breakfast burrito, breakfast sandwich, breakfast pizza'],
        ]],
        ['5800', 'Appetizers and snacks', 40, [
            ['Dips and spreads', 'dip, dips, spread, hummus, guacamole, cheese ball, pate, queso, fondue'],
            ['Finger foods', 'deviled eggs, wings, bites, poppers, pinwheels, roll-ups, roll ups, crostini, bruschetta, canapes, stuffed mushrooms, skewers, sliders, nachos'],
            ['Snack mixes', 'snack mix, trail mix, chex mix, party mix, popcorn, roasted nuts, spiced nuts, candied nuts'],
            ['Dumplings and rolls', 'egg rolls, spring rolls, dumplings, wontons, empanadas, pot stickers, potstickers, samosas, gyoza'],
            ['Chips and crackers', 'chips, crackers, crisps'],
        ]],
        ['5900', 'Sauces and condiments', 30, [
            ['Sauces', 'sauce, sauces'],
            ['Dressings', 'dressing, vinaigrette'],
            ['Marinades and rubs', 'marinade, rub, dry rub, seasoning, spice mix, brine'],
            ['Gravies', 'gravy'],
            ['Jams and preserves', 'jam, jelly, preserves, marmalade, fruit butter, apple butter, conserve'],
            ['Pickles and relishes', 'pickles, pickled, relish, chutney, chow chow, piccalilli'],
            ['Salsas', 'salsa, pico de gallo'],
        ]],
        ['6000', 'Drinks', 40, [
            ['Smoothies and shakes', 'smoothie, smoothies, shake, milkshake, malt, frappe'],
            ['Punches and lemonades', 'punch, lemonade, limeade, agua fresca, spritzer'],
            ['Coffee and tea drinks', 'coffee, latte, cappuccino, mocha, tea, chai, iced tea'],
            ['Cocktails', 'cocktail, martini, margarita, sangria, daiquiri, mojito, eggnog, toddy, whiskey sour, amaretto sour, mimosa, bloody mary'],
            ['Hot drinks', 'hot chocolate, hot cocoa, cider, wassail, mulled wine'],
        ]],
        ['6100', 'Preserving and canning', 30, [
            ['Canning', 'canning, home canned, water bath'],
            ['Freezer', 'freezer, frozen'],
            ['Dried and cured', 'jerky, cured, dehydrated'],
        ]],
    ];
    return ['food' => $food, 'dish' => $dish];
}

function fcc_seed(PDO $pdo): void {
    $ins = $pdo->prepare('INSERT INTO fc_cat (id, tree, parent_id, name, weight, scope, sorts, sort_order, usda_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $wIns = $pdo->prepare('INSERT IGNORE INTO fc_cat_word (tree, word, cat_id) VALUES (?, ?, ?)');   // the first branch to list a word keeps it
    $pdo->beginTransaction();
    try {
        foreach (fcc_seed_data() as $tree => $roots) {
            $scope = $tree === 'dish' ? 'title' : 'both';
            foreach ($roots as $ri => [$code, $name, $w, $kids]) {
                $rootId = (int)$code;
                $ins->execute([$rootId, $tree, null, $name, $w, $scope, $w > 0 ? 1 : 0, $ri, $tree === 'food' ? $code : null]);
                $next = $rootId + 1; $ki = 0;
                // children take root+1, root+2…; grandchildren follow straight after their parent (all inside the root's hundred)
                $add = function (array $kids, int $parent, int $defW) use (&$add, &$next, &$ki, $ins, $wIns, $tree, $scope) {
                    foreach ($kids as $k) {
                        $kName = $k[0]; $kWords = $k[1] ?? ''; $kW = (int)($k[2] ?? $defW); $kSorts = isset($k[3]) ? (int)$k[3] : ($kW > 0 ? 1 : 0);
                        $id = $next++;
                        $ins->execute([$id, $tree, $parent, $kName, $kW, $k[5] ?? $scope, $kSorts, $ki++, null]);
                        foreach (fcc_words($kWords) as $word) $wIns->execute([$tree, $word, $id]);
                        if (!empty($k[4])) $add($k[4], $id, $kW);
                    }
                };
                $add($kids, $rootId, $w);
            }
        }
        $pdo->commit();
    } catch (Throwable $e) { $pdo->rollBack(); throw $e; }
}

// ---------------------------------------------------------------------------------------------- reading the trees
function fcc_nodes(PDO $pdo): array {
    static $nodes = null; if ($nodes !== null) return $nodes;
    $nodes = [];
    foreach ($pdo->query('SELECT id, tree, parent_id, name, weight, scope, sorts, active, sort_order, usda_code, note FROM fc_cat ORDER BY tree, sort_order, id') as $r) {
        $nodes[(int)$r['id']] = ['id' => (int)$r['id'], 'tree' => $r['tree'], 'parent' => $r['parent_id'] === null ? null : (int)$r['parent_id'],
            'name' => $r['name'], 'words' => [], 'weight' => (int)$r['weight'], 'scope' => $r['scope'], 'sorts' => (int)$r['sorts'],
            'active' => (int)$r['active'], 'sort' => (int)$r['sort_order'], 'usda' => $r['usda_code'], 'note' => $r['note']];
    }
    foreach ($pdo->query('SELECT cat_id, word FROM fc_cat_word ORDER BY cat_id, word') as $r) if (isset($nodes[(int)$r['cat_id']])) $nodes[(int)$r['cat_id']]['words'][] = $r['word'];
    return $nodes;
}
function fcc_path(array $nodes, int $id): string {
    $p = []; $guard = 0;
    while (isset($nodes[$id]) && $guard++ < 12) { array_unshift($p, $nodes[$id]['name']); $id = (int)$nodes[$id]['parent']; if (!$id) break; }
    return implode(' › ', $p);
}
function fcc_words(string $w): array {
    $out = [];
    foreach (preg_split('/[,\n;]+/', mb_strtolower($w)) as $p) { $p = trim(preg_replace('/\s+/', ' ', $p)); if ($p !== '') $out[] = $p; }
    return $out;
}

/** one tree's matcher: a single pattern of every phrase, longest first (so "chicken broth" is taken before "chicken") */
function fcc_matcher(array $nodes, string $tree): array {
    $map = [];
    foreach ($nodes as $n) {
        if ($n['tree'] !== $tree || !$n['active']) continue;
        foreach ($n['words'] as $p) {
            $map[$p] = $n['id'];
            // the one-of form too: "cinnamon rolls" also finds "cinnamon roll", "cherries" finds "cherry"
            $one = preg_match('/ies$/', $p) ? preg_replace('/ies$/', 'y', $p) : (preg_match('/[^s]s$/', $p) ? substr($p, 0, -1) : '');
            if ($one !== '' && strlen($one) > 2 && !isset($map[$one])) $map[$one] = $n['id'];
        }
    }
    $keys = array_keys($map);
    usort($keys, fn ($a, $b) => strlen($b) <=> strlen($a));
    $alt = implode('|', array_map(fn ($k) => preg_quote($k, '/'), $keys));
    return ['map' => $map, 're' => $alt === '' ? null : '/(?<![\p{L}\p{N}])(?:' . $alt . ')(?:e?s)?(?![\p{L}\p{N}])/u'];
}
function fcc_find(array $m, string $text): array {
    if (!$m['re'] || $text === '') return [];
    preg_match_all($m['re'], mb_strtolower($text), $all);
    $hits = [];
    foreach ($all[0] as $w) {
        $id = $m['map'][$w] ?? $m['map'][preg_replace('/es$/', '', $w)] ?? $m['map'][preg_replace('/s$/', '', $w)] ?? $m['map'][preg_replace('/ies$/', 'y', $w)] ?? null;
        if ($id) $hits[] = [$id, $w];
    }
    return $hits;
}

/** ingredient lines of a recipe row (ingredients_json when there is one, else the joined text) */
function fcc_lines(array $row): array {
    $j = json_decode((string)($row['ingredients_json'] ?? ''), true);
    if (is_array($j) && $j) return array_values(array_filter(array_map(fn ($x) => is_array($x) ? trim(($x['amount'] ?? '') . ' ' . ($x['item'] ?? '')) : trim((string)$x), $j)));
    return array_values(array_filter(array_map('trim', preg_split('/\n|, (?=\d)/', (string)($row['ingredients_text'] ?? '')))));
}

/**
 * Sort one recipe into the trees. Score = weight × where it was found: in the title (×2, +60), and in the ingredients
 * (earlier lines count more: the first line is usually the main thing). Per tree the top score is P, others at or
 * above 40 are S. Branches marked "sorts: no" use up their words but never become a category.
 */
function fcc_classify(PDO $pdo, string $title, array $lines): array {
    static $mm = [];
    $nodes = fcc_nodes($pdo);
    $out = ['P' => [], 'S' => [], 'hits' => [], 'foods' => []];
    foreach (['food', 'dish'] as $tree) {
        $m = $mm[$tree] ??= fcc_matcher($nodes, $tree); $score = [];   // built once per run, not per recipe
        $note = function (int $id, string $w, string $where, float $s) use (&$score, &$out, $nodes) {
            $n = $nodes[$id];
            $out['hits'][] = ['id' => $id, 'tree' => $n['tree'], 'word' => $w, 'where' => $where, 'counts' => (bool)$n['sorts'], 'name' => $n['name']];
            if (!$n['sorts'] || $n['weight'] <= 0) return;
            $score[$id] = max($score[$id] ?? 0, 0) + $s;
        };
        $titleScope = fn ($id) => $nodes[$id]['scope'] !== 'ingredients';
        $ingScope = fn ($id) => $nodes[$id]['scope'] !== 'title';
        foreach (fcc_find($m, $title) as [$id, $w]) if ($titleScope($id)) $note($id, $w, 'title', $nodes[$id]['weight'] * 2 + 60);
        $seen = [];
        foreach ($lines as $i => $line) foreach (fcc_find($m, $line) as [$id, $w]) {
            if (!$ingScope($id) || isset($seen[$id])) continue; $seen[$id] = true;
            $note($id, $w, 'line ' . ($i + 1), $nodes[$id]['weight'] * max(0.4, 1 - 0.06 * $i));
        }
        // the title says "beef", the ingredients say "ground beef": the exact kind (same group) takes the title's credit
        $root = function (int $id) use ($nodes) { for ($g = 0; $g < 12 && $nodes[$id]['parent']; $g++) $id = (int)$nodes[$id]['parent']; return $id; };
        foreach (array_keys($score) as $tid) {
            if (isset($seen[$tid])) continue;   // in the ingredients too: it stands on its own
            $best = null;
            foreach ($seen as $iid => $_) if ($iid !== $tid && isset($score[$iid]) && $root($iid) === $root($tid) && ($best === null || $score[$iid] > $score[$best])) $best = $iid;
            if ($best !== null) { $score[$best] += $score[$tid]; unset($score[$tid]); }
        }
        if ($tree === 'food') $out['foods'] = array_keys($seen);   // every food in it, small ones too (exclusions need butter, gelatin…)
        arsort($score);
        $first = true;
        foreach ($score as $id => $s) {
            $row = ['id' => $id, 'tree' => $tree, 'score' => (int)round($s), 'path' => fcc_path($nodes, $id)];
            if ($first) { if ($s >= 25) { $out['P'][$tree] = $row; $first = false; } continue; }
            if ($s >= 40 && $nodes[$id]['weight'] >= 25) $out['S'][] = $row;   // little things (bread, lemon juice) never become an S
        }
    }
    return $out;
}

// ---------------------------------------------------------------------------------------------- sorting the recipes
/**
 * Sort recipes id > $from AND id <= $to into the trees: their auto P/S lines and their food lines are replaced; lines
 * set by hand stay, and a tree with a hand P gets no auto P. Returns the number of recipes looked at.
 */
function fcc_sort_range(PDO $pdo, int $from, int $to): int {
    $rows = $pdo->query("SELECT id, title, ingredients_json, ingredients_text FROM recipes WHERE id > {$from} AND id <= {$to}")->fetchAll(PDO::FETCH_ASSOC);
    $hand = [];
    foreach ($pdo->query("SELECT rc.recipe_id, rc.cat_id, rc.role, c.tree FROM fc_recipe_cat rc JOIN fc_cat c ON c.id = rc.cat_id WHERE rc.recipe_id > {$from} AND rc.recipe_id <= {$to} AND rc.how IN ('hand', 'ai')") as $h)
        $hand[(int)$h['recipe_id']][(int)$h['cat_id']] = $h['role'] . $h['tree'];
    $cat = []; $food = []; $unsure = [];
    foreach ($rows as $r) {
        $rid = (int)$r['id']; $c = fcc_classify($pdo, (string)$r['title'], fcc_lines($r)); $mine = $hand[$rid] ?? [];
        foreach ($c['P'] as $tree => $p) if (!in_array('P' . $tree, $mine, true) && !isset($mine[$p['id']])) $cat[] = "({$rid},{$p['id']},'P','auto'," . min(65535, $p['score']) . ')';
        foreach ($c['S'] as $p) if (!isset($mine[$p['id']])) $cat[] = "({$rid},{$p['id']},'S','auto'," . min(65535, $p['score']) . ')';
        foreach ($c['foods'] as $fid) $food[] = "({$rid},{$fid})";
        // unsure only when neither tree says much: flour-sugar-egg cookies have no main food, and their Dish P files them fine
        $fp = $c['P']['food']['score'] ?? 0; $dp = !empty($c['P']['dish']);
        if (!$fp && !$dp) $unsure[] = "({$rid},'no_food',0)"; elseif (!$dp && $fp < 60) $unsure[] = "({$rid},'weak_food',{$fp})";
    }
    for ($try = 1; ; $try++) {
    $pdo->beginTransaction();
    try {
        $pdo->exec("DELETE FROM fc_recipe_cat WHERE recipe_id > {$from} AND recipe_id <= {$to} AND how = 'auto'");   // 'hand' and 'ai' lines stay
        $pdo->exec("DELETE FROM fc_recipe_food WHERE recipe_id > {$from} AND recipe_id <= {$to}");
        $pdo->exec("DELETE FROM fc_recipe_unsure WHERE recipe_id > {$from} AND recipe_id <= {$to}");
        foreach (array_chunk($unsure, 2000) as $part) $pdo->exec('INSERT IGNORE INTO fc_recipe_unsure (recipe_id, why, best_score) VALUES ' . implode(',', $part));
        foreach (array_chunk($cat, 2000) as $part) $pdo->exec('INSERT IGNORE INTO fc_recipe_cat (recipe_id, cat_id, role, how, score) VALUES ' . implode(',', $part));
        foreach (array_chunk($food, 2000) as $part) $pdo->exec('INSERT IGNORE INTO fc_recipe_food (recipe_id, cat_id) VALUES ' . implode(',', $part));
        $pdo->commit();
        break;
    } catch (PDOException $e) {
        $pdo->rollBack();
        // two sorters side by side can trip over each other's range locks: wait a moment and do this chunk again
        if ($try < 6 && in_array((int)($e->errorInfo[1] ?? 0), [1213, 1205], true)) { usleep(200000 * $try); continue; }
        throw $e;
    }
    }
    return count($rows);
}

/** the counts per branch (seconds: read from the link tables' cat_id indexes) */
function fcc_counts(PDO $pdo): void {
    $pdo->beginTransaction();
    try {
        $pdo->exec('DELETE FROM fc_cat_count');
        $pdo->exec("INSERT INTO fc_cat_count (cat_id, n_p, n_s, updated) SELECT cat_id, SUM(role = 'P'), SUM(role = 'S'), NOW() FROM fc_recipe_cat GROUP BY cat_id");
        $pdo->exec('INSERT INTO fc_cat_count (cat_id, n_food, updated) SELECT cat_id, COUNT(*), NOW() FROM fc_recipe_food GROUP BY cat_id
            ON DUPLICATE KEY UPDATE n_food = VALUES(n_food)');
        if (fcl_ready($pdo)) $pdo->exec("UPDATE fc_cat_count k JOIN (SELECT rc.cat_id, COUNT(*) n FROM fc_recipe_cat rc JOIN recipe_list l ON l.id = rc.recipe_id
            WHERE rc.role = 'P' AND l.visibility = 'public' GROUP BY rc.cat_id) x ON x.cat_id = k.cat_id SET k.n_p_public = x.n");
        $pdo->commit();
    } catch (Throwable $e) { $pdo->rollBack(); throw $e; }
}

// ---------------------------------------------------------------------------------------------- the API
function fcc_route(PDO $pdo, string $route, string $method, array $body, ?array $user): void {
    if (strpos($route, '/api/cats/') !== 0) return;
    fcc_tables($pdo);
    $owner = $user && ($user['role'] ?? '') === 'owner';
    $need = function () use ($owner) { if (!$owner) api_json(['error' => 'The category trees are changed by the owner (Manage).'], 403); };

    if ($route === '/api/cats/tree' && $method === 'GET') {
        $nodes = array_values(fcc_nodes($pdo));
        if (!$owner) $nodes = array_values(array_filter($nodes, fn ($n) => $n['active']));
        api_json(['nodes' => $nodes, 'owner' => $owner]);
    }
    if ($route === '/api/cats/save' && $method === 'POST') {
        $need();
        $id = (int)($body['id'] ?? 0); $nodes = fcc_nodes($pdo);
        $name = trim(mb_substr((string)($body['name'] ?? ''), 0, 80));
        if ($name === '') api_json(['error' => 'A branch needs a name.'], 400);
        $parent = ($body['parent'] ?? null) ? (int)$body['parent'] : null;
        if ($parent && !isset($nodes[$parent])) api_json(['error' => "There is no branch #{$parent}."], 400);
        $tree = $id && isset($nodes[$id]) ? $nodes[$id]['tree'] : ($parent ? $nodes[$parent]['tree'] : (in_array($body['tree'] ?? '', ['food', 'dish'], true) ? $body['tree'] : 'food'));
        if ($parent && $nodes[$parent]['tree'] !== $tree) api_json(['error' => 'A branch stays in its own tree (Food or Dish): make a new one in the other tree instead.'], 400);
        if ($id && $parent) { // no loops: the new parent may not sit under this branch
            for ($p = $parent, $g = 0; $p && $g < 20; $p = (int)($nodes[$p]['parent'] ?? 0), $g++) if ($p === $id) api_json(['error' => 'A branch cannot go under itself.'], 400);
        }
        $words = is_array($body['words'] ?? null) ? fcc_words(implode(',', $body['words'])) : fcc_words((string)($body['words'] ?? ''));
        $vals = [$tree, $parent, $name, max(0, min(100, (int)($body['weight'] ?? 40))),
            in_array($body['scope'] ?? '', ['both', 'title', 'ingredients'], true) ? $body['scope'] : ($tree === 'dish' ? 'title' : 'both'),
            !empty($body['sorts']) ? 1 : 0, array_key_exists('active', $body) ? (!empty($body['active']) ? 1 : 0) : 1,
            trim(mb_substr((string)($body['note'] ?? ''), 0, 255)) ?: null];
        if ($id) {
            if (!isset($nodes[$id])) api_json(['error' => "There is no branch #{$id}."], 404);
            $pdo->prepare('UPDATE fc_cat SET tree = ?, parent_id = ?, name = ?, weight = ?, scope = ?, sorts = ?, active = ?, note = ? WHERE id = ?')->execute(array_merge($vals, [$id]));
        } else {
            $order = (int)$pdo->query('SELECT COALESCE(MAX(sort_order), -1) + 1 FROM fc_cat WHERE parent_id ' . ($parent ? '= ' . $parent : 'IS NULL'))->fetchColumn();
            $pdo->prepare('INSERT INTO fc_cat (tree, parent_id, name, weight, scope, sorts, active, note, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')->execute(array_merge($vals, [$order]));
            $id = (int)$pdo->lastInsertId();
        }
        // the words: this branch's rows in fc_cat_word; a word another branch of the tree already has stays there (and is named)
        $pdo->prepare('DELETE FROM fc_cat_word WHERE cat_id = ?')->execute([$id]);
        $wIns = $pdo->prepare('INSERT IGNORE INTO fc_cat_word (tree, word, cat_id) VALUES (?, ?, ?)');
        $owner = $pdo->prepare('SELECT w.cat_id, c.name FROM fc_cat_word w JOIN fc_cat c ON c.id = w.cat_id WHERE w.tree = ? AND w.word = ?');
        $clash = [];
        foreach ($words as $w) {
            $wIns->execute([$tree, mb_substr($w, 0, 120), $id]);
            if (!$wIns->rowCount()) { $owner->execute([$tree, $w]); $o = $owner->fetch(); if ($o) $clash[] = ['word' => $w, 'id' => (int)$o['cat_id'], 'name' => $o['name']]; }
        }
        api_json(['ok' => true, 'id' => $id, 'clash' => array_slice($clash, 0, 12)]);
    }
    if ($route === '/api/cats/order' && $method === 'POST') {
        $need();
        $st = $pdo->prepare('UPDATE fc_cat SET sort_order = ? WHERE id = ?');
        foreach (array_values((array)($body['ids'] ?? [])) as $i => $id) $st->execute([$i, (int)$id]);
        api_json(['ok' => true]);
    }
    if ($route === '/api/cats/delete' && $method === 'POST') {
        $need();
        $id = (int)($body['id'] ?? 0);
        $kids = $pdo->prepare('SELECT COUNT(*) FROM fc_cat WHERE parent_id = ?'); $kids->execute([$id]);
        if ((int)$kids->fetchColumn()) api_json(['error' => 'Move or delete the branches under it first.'], 400);
        $used = $pdo->prepare('SELECT COUNT(*) FROM fc_recipe_cat WHERE cat_id = ?'); $used->execute([$id]);
        if ((int)$used->fetchColumn()) { $pdo->prepare('UPDATE fc_cat SET active = 0 WHERE id = ?')->execute([$id]); api_json(['ok' => true, 'hidden' => true]); }
        $pdo->prepare('DELETE FROM fc_cat_word WHERE cat_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM fc_cat WHERE id = ?')->execute([$id]);
        api_json(['ok' => true]);
    }
    if ($route === '/api/cats/try' && $method === 'POST') {
        $need();
        $title = (string)($body['title'] ?? ''); $lines = array_values(array_filter(array_map('trim', (array)($body['lines'] ?? []))));
        if (!empty($body['recipeId'])) {
            $st = $pdo->prepare('SELECT id, title, ingredients_json, ingredients_text FROM recipes WHERE id = ?'); $st->execute([(int)$body['recipeId']]);
            $row = $st->fetch(PDO::FETCH_ASSOC); if (!$row) api_json(['error' => 'No recipe #' . (int)$body['recipeId'] . '.'], 404);
            $title = (string)$row['title']; $lines = fcc_lines($row);
        } elseif (!empty($body['random'])) {
            $max = (int)$pdo->query('SELECT MAX(id) FROM recipes')->fetchColumn();
            $st = $pdo->prepare('SELECT id, title, ingredients_json, ingredients_text FROM recipes WHERE id >= ? ORDER BY id LIMIT 1'); $st->execute([random_int(1, max(1, $max))]);
            $row = $st->fetch(PDO::FETCH_ASSOC) ?: []; $title = (string)($row['title'] ?? ''); $lines = fcc_lines($row); $body['recipeId'] = (int)($row['id'] ?? 0);
        }
        $r = fcc_classify($pdo, $title, $lines);
        api_json(['recipeId' => (int)($body['recipeId'] ?? 0), 'title' => $title, 'lines' => $lines] + $r);
    }
    api_json(['error' => 'Unknown category route.'], 404);
}
